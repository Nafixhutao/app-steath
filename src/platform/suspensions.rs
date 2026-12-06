use laravel::db;
use laravel::time::Timestamp;
use serde::Serialize;

use crate::platform::{node_agent, nodes};

/// One Organization with each of its Services, for the cross-organization
/// search that sits beside the abuse queue.
#[derive(Clone, Debug, Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AdminResource {
    #[db(rename = "organizationId")]
    pub organization_id: String,
    #[db(rename = "organizationName")]
    pub organization_name: String,
    #[db(rename = "organizationSlug")]
    pub organization_slug: String,
    #[db(rename = "suspendedAt")]
    pub suspended_at: Option<Timestamp>,
    #[db(rename = "serviceId")]
    pub service_id: Option<String>,
    #[db(rename = "serviceName")]
    pub service_name: Option<String>,
    #[db(rename = "platformHostname")]
    pub platform_hostname: Option<String>,
    pub status: Option<String>,
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("Organization tidak ditemukan.")]
#[status(404)]
pub struct OrganizationNotFound;

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("Service tidak ditemukan.")]
#[status(404)]
pub struct ServiceNotFound;

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("Service ini tidak sedang ditangguhkan.")]
#[status(409)]
pub struct ServiceNotSuspended;

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("Organization ini tidak sedang ditangguhkan.")]
#[status(409)]
pub struct OrganizationNotSuspended;

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("Buka penangguhan Organization dulu sebelum memulihkan Service ini.")]
#[status(409)]
pub struct OrganizationSuspended;

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("Node Agent tidak bisa menangguhkan Service. Coba lagi saat node sehat.")]
#[status(502)]
pub struct AgentFailed;

/// Searches Organizations and their Services by name, slug, or hostname. The
/// query is escaped so `%` and `_` are literals rather than wildcards.
pub async fn list_admin_resources(query: &str) -> laravel::Result<Vec<AdminResource>> {
    let escaped = query.trim().replace('!', "!!").replace('%', "!%").replace('_', "!_");
    let pattern = format!("%{escaped}%");

    db::query!(
        r#"SELECT o."id" AS "organizationId", o."name" AS "organizationName",
                  o."slug" AS "organizationSlug", o."suspendedAt",
                  s."id" AS "serviceId", s."name" AS "serviceName",
                  s."platformHostname", s."status"
           FROM "organization" o
           LEFT JOIN "project" p ON p."organizationId" = o."id"
           LEFT JOIN "service" s ON s."projectId" = p."id"
           WHERE o."name" ILIKE {pattern} ESCAPE '!'
              OR o."slug" ILIKE {pattern} ESCAPE '!'
              OR s."name" ILIKE {pattern} ESCAPE '!'
              OR s."platformHostname" ILIKE {pattern} ESCAPE '!'
           ORDER BY o."name", s."name" LIMIT 100"#
    )
    .select_as::<AdminResource>()
    .await
}

async fn apply_agent(reply: node_agent::Reply<serde_json::Value>) -> laravel::Result<()> {
    match reply {
        // A Service without a container has no route to suspend; the row update
        // is still correct, so a missing container is not a failure.
        node_agent::Reply::Accepted(_) | node_agent::Reply::Refused(404) => Ok(()),
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => Err(AgentFailed.into()),
    }
}

/// Stops one Service and serves an administrative 503. The row is locked for
/// the whole Agent call so a failed call rolls the row back instead of marking
/// a Service suspended while its old route still answers.
pub async fn suspend_service(service_id: &str) -> laravel::Result<()> {
    db::transaction(async move |_| {
        #[derive(laravel::db::FromRow)]
        struct State {
            status: String,
        }

        let state = db::query!(r#"SELECT "status" FROM "service" WHERE "id" = {service_id} FOR UPDATE"#)
            .select_one_as::<State>()
            .await?
            .ok_or(ServiceNotFound)?;

        if state.status != "suspended" {
            db::query!(
                r#"UPDATE "service"
                   SET "suspendedFromStatus" = "status", "status" = 'suspended'
                   WHERE "id" = {service_id}"#
            )
            .update()
            .await?;
        }

        let node = nodes::require_healthy().await?;
        apply_agent(node_agent::suspend_service(&node, service_id).await).await
    })
    .await
}

/// Restores one Service to the status it had before suspension. An
/// Organization-level restore passes `organization_override`, because the
/// Organization itself is still marked suspended until every Service is back.
/// The row stays locked for the entire Agent call so a concurrent suspension or
/// failed Agent call cannot leave the DB and router out of sync.
pub async fn unsuspend_service(service_id: &str, organization_override: bool) -> laravel::Result<()> {
    db::transaction(async move |_| {
        #[derive(laravel::db::FromRow)]
        struct State {
            #[db(rename = "suspendedFromStatus")]
            suspended_from_status: Option<String>,
        }

        let state = db::query!(
            r#"SELECT "suspendedFromStatus" FROM "service"
               WHERE "id" = {service_id} FOR UPDATE"#
        )
        .select_one_as::<State>()
        .await?
        .ok_or(ServiceNotFound)?;
        let previous = state.suspended_from_status.ok_or(ServiceNotSuspended)?;

        if !organization_override {
            let suspended = db::query!(
                r#"SELECT (o."suspendedAt" IS NOT NULL) AS "suspended"
                   FROM "organization" o
                   JOIN "project" p ON p."organizationId" = o."id"
                   JOIN "service" s ON s."projectId" = p."id"
                   WHERE s."id" = {service_id}"#
            )
            .scalar::<bool>()
            .await?
            .unwrap_or(false);

            if suspended {
                return Err(OrganizationSuspended.into());
            }
        }

        let target_status = if previous == "deploying" {
            let active = db::query!(
                r#"SELECT 1 FROM "deployment"
                   WHERE "serviceId" = {service_id}
                     AND "status" IN ('queued', 'building', 'deploying')
                   LIMIT 1"#
            )
            .scalar::<i32>()
            .await?;
            if active.is_some() {
                "deploying".to_owned()
            } else {
                let running = db::query!(
                    r#"SELECT 1 FROM "deployment"
                       WHERE "serviceId" = {service_id} AND "status" = 'running'
                       LIMIT 1"#
                )
                .scalar::<i32>()
                .await?;
                if running.is_some() {
                    "running".to_owned()
                } else {
                    "not_deployed".to_owned()
                }
            }
        } else {
            previous
        };

        let node = nodes::require_healthy().await?;
        apply_agent(node_agent::unsuspend_service(&node, service_id, target_status == "running").await).await?;

        db::query!(
            r#"UPDATE "service"
               SET "status" = {target_status}, "suspendedFromStatus" = NULL,
                   "organizationSuspended" = false
               WHERE "id" = {service_id}"#
        )
        .update()
        .await?;

        Ok(())
    })
    .await
}

/// Suspends every Service in an Organization. A Service already suspended on
/// its own keeps that ownership and stays suspended when the Organization is
/// restored; only the ones this action stops are marked as Organization-owned.
pub async fn suspend_organization(organization_id: &str) -> laravel::Result<()> {
    let updated = db::query!(
        r#"UPDATE "organization" SET "suspendedAt" = COALESCE("suspendedAt", now())
           WHERE "id" = {organization_id}"#
    )
    .update()
    .await?;
    if updated == 0 {
        return Err(OrganizationNotFound.into());
    }

    #[derive(laravel::db::FromRow)]
    struct ServiceState {
        id: String,
        status: String,
        #[db(rename = "organizationSuspended")]
        organization_suspended: bool,
    }

    let services = db::query!(
        r#"SELECT s."id", s."status", s."organizationSuspended"
           FROM "service" s JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id}"#
    )
    .select_as::<ServiceState>()
    .await?;

    for service in services {
        if service.status == "suspended" {
            if service.organization_suspended {
                let node = nodes::require_healthy().await?;
                apply_agent(node_agent::suspend_service(&node, &service.id).await).await?;
            }
            continue;
        }

        let id = &service.id;
        db::query!(r#"UPDATE "service" SET "organizationSuspended" = true WHERE "id" = {id}"#)
            .update()
            .await?;
        suspend_service(&service.id).await?;
    }

    Ok(())
}

/// Restores every Service this Organization's suspension stopped, then clears
/// the Organization flag. The Organization stays suspended until all Services
/// are back, so a failed Agent call leaves a state a retry can continue.
pub async fn unsuspend_organization(organization_id: &str) -> laravel::Result<()> {
    let suspended_at = db::query!(r#"SELECT "suspendedAt" FROM "organization" WHERE "id" = {organization_id}"#)
        .select_one_as::<SuspendedAt>()
        .await?
        .ok_or(OrganizationNotFound)?;
    if suspended_at.suspended_at.is_none() {
        return Err(OrganizationNotSuspended.into());
    }

    let services = db::query!(
        r#"SELECT s."id"
           FROM "service" s JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id}
             AND s."suspendedFromStatus" IS NOT NULL
             AND s."organizationSuspended" = true"#
    )
    .select_as::<ServiceId>()
    .await?;

    for service in services {
        unsuspend_service(&service.id, true).await?;
    }

    db::query!(r#"UPDATE "organization" SET "suspendedAt" = NULL WHERE "id" = {organization_id}"#)
        .update()
        .await?;

    Ok(())
}

#[derive(laravel::db::FromRow)]
struct SuspendedAt {
    #[db(rename = "suspendedAt")]
    suspended_at: Option<Timestamp>,
}

#[derive(laravel::db::FromRow)]
struct ServiceId {
    id: String,
}
