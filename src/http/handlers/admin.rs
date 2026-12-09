use laravel::auth::Authenticated;
use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::pagination::{self, Paginator};
use laravel::prelude::*;
use laravel::time::Timestamp;

use crate::models::User;

/// Admin list pages hold this many rows; the paginator builds the links.
const ADMIN_PER_PAGE: u64 = 50;

/// Current page and the SQL offset for it. Every admin list orders newest
/// first, so pages stay stable as long as nothing is inserted between requests.
fn page_window() -> (u64, u64) {
    let page = pagination::current_page();
    (page, (page - 1) * ADMIN_PER_PAGE)
}

/// Every Admin handler starts here. The allowlisted account is the only one the
/// gate lets through in the first place, but the check is repeated so a future
/// route can never render admin data without it.
pub(crate) fn require_admin(user: &User) -> laravel::Result<()> {
    if user.is_platform_admin() {
        Ok(())
    } else {
        laravel::abort!(403, "Platform admins only.")
    }
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RecentDeployment {
    pub id: String,
    #[db(rename = "serviceName")]
    pub service_name: String,
    pub status: String,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct NodeSummary {
    pub id: String,
    pub name: String,
    pub status: String,
    #[db(rename = "lastSeenAt")]
    pub last_seen_at: Option<Timestamp>,
    pub capacity: serde_json::Value,
}

/// The platform-admin landing page: the numbers an operator checks first.
pub async fn show(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let counts = serde_json::json!({
        "users": db::table("user").count().await?,
        "organizations": db::table("organization").count().await?,
        "projects": db::table("project").count().await?,
        "services": db::table("service").count().await?,
        "databases": db::table("database").count().await?,
        "buckets": db::table("storage_bucket").count().await?,
        "backups": db::table("backup").count().await?,
        "deployments": db::table("deployment").count().await?,
        "nodes": db::table("node").count().await?,
    });

    let recent = db::query!(
        r#"SELECT d."id", s."name" AS "serviceName", d."status", d."createdAt"
           FROM "deployment" d JOIN "service" s ON s."id" = d."serviceId"
           ORDER BY d."createdAt" DESC LIMIT 8"#
    )
    .select_as::<RecentDeployment>()
    .await?;

    #[derive(laravel::db::FromRow)]
    struct JobCount {
        status: String,
        count: i64,
    }

    let jobs = db::query!(r#"SELECT "status", count(*)::bigint AS "count" FROM "job" GROUP BY "status""#)
        .select_as::<JobCount>()
        .await?;
    let jobs = jobs
        .into_iter()
        .map(|row| (row.status, row.count))
        .collect::<std::collections::BTreeMap<_, _>>();

    let nodes = db::query!(
        r#"SELECT "id", "name", "status", "lastSeenAt", "capacity"
           FROM "node" ORDER BY "name""#
    )
    .select_as::<NodeSummary>()
    .await?;

    Ok(inertia::render(
        "Admin/Dashboard",
        props! {
            user => user,
            counts,
            recent_deployments => recent,
            jobs,
            nodes,
        },
    ))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AdminUser {
    pub id: String,
    pub name: String,
    pub email: String,
    #[db(rename = "platformAdmin")]
    pub platform_admin: bool,
    #[db(rename = "organizationCount")]
    pub organization_count: i64,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

pub async fn users(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let (page, offset) = page_window();
    let users = db::query!(
        r#"SELECT u."id", u."name", u."email", u."platformAdmin",
                  (SELECT count(*) FROM "member" m WHERE m."userId" = u."id")::bigint AS "organizationCount",
                  u."createdAt"
           FROM "user" u ORDER BY u."createdAt" DESC LIMIT {ADMIN_PER_PAGE} OFFSET {offset}"#
    )
    .select_as::<AdminUser>()
    .await?;
    let total = db::query!(r#"SELECT count(*) FROM "user""#)
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let users = Paginator::new(users, total as u64, ADMIN_PER_PAGE, page);

    Ok(inertia::render("Admin/Users", props! { user => user, users }))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AssistantProvider {
    pub id: String,
    pub label: String,
    #[db(rename = "baseUrl")]
    pub base_url: String,
    #[db(rename = "defaultModel")]
    pub default_model: Option<String>,
    pub active: bool,
    #[db(rename = "hasKey")]
    pub has_key: bool,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct OAuthProvider {
    pub provider: String,
    #[db(rename = "clientId")]
    pub client_id: String,
    pub configured: bool,
    #[db(rename = "updatedAt")]
    pub updated_at: Timestamp,
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct EmailProvider {
    pub provider: String,
    pub enabled: bool,
    pub priority: i32,
    #[db(rename = "fromEmail")]
    pub from_email: String,
    #[db(rename = "fromName")]
    pub from_name: String,
    #[db(rename = "usedMonth")]
    pub used_month: i32,
    #[db(rename = "monthlyLimit")]
    pub monthly_limit: i32,
    #[db(rename = "usedDay")]
    pub used_day: i32,
    #[db(rename = "dailyLimit")]
    pub daily_limit: i32,
    #[db(rename = "lastError")]
    pub last_error: Option<String>,
}

pub async fn providers(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let assistants = db::query!(
        r#"SELECT "id", "label", "baseUrl", "defaultModel", "active",
                  ("apiKeyEncrypted" IS NOT NULL) AS "hasKey", "createdAt"
           FROM "assistant_provider" ORDER BY "active" DESC, "createdAt""#
    )
    .select_as::<AssistantProvider>()
    .await?;

    let oauth = db::query!(
        r#"SELECT "provider", "clientId", true AS "configured", "updatedAt"
           FROM "oauth_provider_config" ORDER BY "provider""#
    )
    .select_as::<OAuthProvider>()
    .await?;

    let email = db::query!(
        r#"SELECT "provider", "enabled", "priority", "fromEmail", "fromName",
                  "usedMonth", "monthlyLimit", "usedDay", "dailyLimit", "lastError"
           FROM "email_provider" ORDER BY "priority""#
    )
    .select_as::<EmailProvider>()
    .await?;

    Ok(inertia::render(
        "Admin/Providers",
        props! {
            user => user,
            assistants,
            oauth,
            email,
        },
    ))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationUsage {
    pub id: String,
    pub name: String,
    pub projects: i64,
    pub services: i64,
    pub databases: i64,
    pub buckets: i64,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

pub async fn usage(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let totals = serde_json::json!({
        "organizations": db::table("organization").count().await?,
        "projects": db::table("project").count().await?,
        "services": db::table("service").count().await?,
        "databases": db::table("database").count().await?,
        "buckets": db::table("storage_bucket").count().await?,
        "volumes": db::table("volume").count().await?,
        "domains": db::table("custom_domain").count().await?,
        "deployments": db::table("deployment").count().await?,
    });

    let organizations = db::query!(
        r#"SELECT o."id", o."name", o."createdAt",
                  count(DISTINCT p."id")::bigint AS "projects",
                  count(DISTINCT s."id")::bigint AS "services",
                  count(DISTINCT d."id")::bigint AS "databases",
                  count(DISTINCT b."id")::bigint AS "buckets"
           FROM "organization" o
           LEFT JOIN "project" p ON p."organizationId" = o."id"
           LEFT JOIN "service" s ON s."projectId" = p."id"
           LEFT JOIN "database" d ON d."projectId" = p."id"
           LEFT JOIN "storage_bucket" b ON b."projectId" = p."id"
           GROUP BY o."id", o."name", o."createdAt"
           ORDER BY "services" DESC, "projects" DESC LIMIT 50"#
    )
    .select_as::<OrganizationUsage>()
    .await?;

    Ok(inertia::render(
        "Admin/Usage",
        props! {
            user => user,
            totals,
            organizations,
        },
    ))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct InfrastructureNode {
    pub id: String,
    pub name: String,
    pub status: String,
    #[db(rename = "baseUrl")]
    pub base_url: String,
    #[db(rename = "lastSeenAt")]
    pub last_seen_at: Option<Timestamp>,
    pub capacity: serde_json::Value,
    #[db(rename = "cpuPercent")]
    pub cpu_percent: Option<f64>,
    #[db(rename = "memoryUsedMb")]
    pub memory_used_mb: Option<i64>,
    #[db(rename = "memoryTotalMb")]
    pub memory_total_mb: Option<i64>,
    #[db(rename = "storageUsedMb")]
    pub storage_used_mb: Option<i64>,
    #[db(rename = "storageTotalMb")]
    pub storage_total_mb: Option<i64>,
    #[db(rename = "capturedAt")]
    pub captured_at: Option<Timestamp>,
}

pub async fn infrastructure(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let nodes = db::query!(
        r#"SELECT n."id", n."name", n."status", n."baseUrl", n."lastSeenAt", n."capacity",
                  m."cpuPercent"::float8 AS "cpuPercent",
                  m."memoryUsedMb", m."memoryTotalMb",
                  m."storageUsedMb", m."storageTotalMb", m."capturedAt"
           FROM "node" n
           LEFT JOIN LATERAL (
             SELECT * FROM "node_host_metric" h
             WHERE h."nodeId" = n."id" ORDER BY h."capturedAt" DESC LIMIT 1
           ) m ON true
           ORDER BY n."name""#
    )
    .select_as::<InfrastructureNode>()
    .await?;

    Ok(inertia::render("Admin/Infrastructure", props! { user => user, nodes }))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct JobRow {
    pub id: String,
    #[db(rename = "type")]
    pub kind: String,
    pub status: String,
    pub attempts: i32,
    #[db(rename = "lastError")]
    pub last_error: Option<String>,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
    #[db(rename = "updatedAt")]
    pub updated_at: Timestamp,
}

async fn job_counts() -> laravel::Result<std::collections::BTreeMap<String, i64>> {
    #[derive(laravel::db::FromRow)]
    struct Count {
        status: String,
        count: i64,
    }

    let rows = db::query!(r#"SELECT "status", count(*)::bigint AS "count" FROM "job" GROUP BY "status""#)
        .select_as::<Count>()
        .await?;

    Ok(rows.into_iter().map(|row| (row.status, row.count)).collect())
}

pub async fn workers(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let counts = job_counts().await?;
    let jobs = db::query!(
        r#"SELECT "id", "type", "status", "attempts", "lastError", "createdAt", "updatedAt"
           FROM "job" ORDER BY "createdAt" DESC LIMIT 20"#
    )
    .select_as::<JobRow>()
    .await?;
    let stale = db::query!(
        r#"SELECT count(*)::bigint AS "count" FROM "job"
           WHERE "status" = 'running' AND "lockedAt" < now() - interval '15 minutes'"#
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);

    Ok(inertia::render(
        "Admin/Workers",
        props! { user => user, counts, jobs, stale },
    ))
}

pub async fn runs(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let (page, offset) = page_window();
    let jobs = db::query!(
        r#"SELECT "id", "type", "status", "attempts", "lastError", "createdAt", "updatedAt"
           FROM "job" ORDER BY "createdAt" DESC LIMIT {ADMIN_PER_PAGE} OFFSET {offset}"#
    )
    .select_as::<JobRow>()
    .await?;
    let total = db::query!(r#"SELECT count(*) FROM "job""#)
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let jobs = Paginator::new(jobs, total as u64, ADMIN_PER_PAGE, page);

    Ok(inertia::render("Admin/Runs", props! { user => user, jobs }))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AuditRow {
    pub id: i64,
    pub action: String,
    #[db(rename = "organizationName")]
    pub organization_name: Option<String>,
    #[db(rename = "actorEmail")]
    pub actor_email: Option<String>,
    pub details: String,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

pub async fn logs(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let (page, offset) = page_window();
    let events = db::query!(
        r#"SELECT a."id", a."action", o."name" AS "organizationName",
                  u."email" AS "actorEmail", a."details"::text AS "details", a."createdAt"
           FROM "audit_event" a
           LEFT JOIN "organization" o ON o."id" = a."organizationId"
           LEFT JOIN "user" u ON u."id" = a."actorUserId"
           ORDER BY a."createdAt" DESC LIMIT {ADMIN_PER_PAGE} OFFSET {offset}"#
    )
    .select_as::<AuditRow>()
    .await?;
    let total = db::query!(r#"SELECT count(*) FROM "audit_event""#)
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let events = Paginator::new(events, total as u64, ADMIN_PER_PAGE, page);

    Ok(inertia::render("Admin/Logs", props! { user => user, events }))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct FailedDeployment {
    pub id: String,
    #[db(rename = "serviceName")]
    pub service_name: String,
    #[db(rename = "errorMessage")]
    pub error_message: Option<String>,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct FailedBackup {
    pub id: String,
    #[db(rename = "targetType")]
    pub target_type: String,
    #[db(rename = "errorMessage")]
    pub error_message: Option<String>,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

pub async fn errors(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let jobs = db::query!(
        r#"SELECT "id", "type", "status", "attempts", "lastError", "createdAt", "updatedAt"
           FROM "job" WHERE "status" = 'failed' ORDER BY "updatedAt" DESC LIMIT 50"#
    )
    .select_as::<JobRow>()
    .await?;

    let deployments = db::query!(
        r#"SELECT d."id", s."name" AS "serviceName", d."errorMessage", d."createdAt"
           FROM "deployment" d JOIN "service" s ON s."id" = d."serviceId"
           WHERE d."status" = 'failed' ORDER BY d."createdAt" DESC LIMIT 50"#
    )
    .select_as::<FailedDeployment>()
    .await?;

    let backups = db::query!(
        r#"SELECT "id", "targetType", "errorMessage", "createdAt"
           FROM "backup" WHERE "status" = 'failed' ORDER BY "createdAt" DESC LIMIT 50"#
    )
    .select_as::<FailedBackup>()
    .await?;

    Ok(inertia::render(
        "Admin/Errors",
        props! { user => user, jobs, deployments, backups },
    ))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct IncidentRow {
    pub id: String,
    pub title: String,
    pub severity: String,
    pub status: String,
    pub services: serde_json::Value,
    #[db(rename = "startedAt")]
    pub started_at: Timestamp,
    #[db(rename = "resolvedAt")]
    pub resolved_at: Option<Timestamp>,
}

pub async fn incidents(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let incidents = db::query!(
        r#"SELECT "id", "title", "severity", "status", "services", "startedAt", "resolvedAt"
           FROM "admin_incident" ORDER BY "startedAt" DESC LIMIT 50"#
    )
    .select_as::<IncidentRow>()
    .await?;

    Ok(inertia::render("Admin/Incidents", props! { user => user, incidents }))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct FindingRow {
    pub id: String,
    pub scanner: String,
    pub severity: String,
    pub title: String,
    pub urgent: bool,
    #[db(rename = "serviceName")]
    pub service_name: String,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

pub async fn findings(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let (page, offset) = page_window();
    let findings = db::query!(
        r#"SELECT f."id", f."scanner", f."severity", f."title", f."urgent",
                  s."name" AS "serviceName", f."createdAt"
           FROM "scan_finding" f
           JOIN "deployment" d ON d."id" = f."deploymentId"
           JOIN "service" s ON s."id" = d."serviceId"
           ORDER BY f."urgent" DESC, f."createdAt" DESC LIMIT {ADMIN_PER_PAGE} OFFSET {offset}"#
    )
    .select_as::<FindingRow>()
    .await?;
    let total = db::query!(r#"SELECT count(*) FROM "scan_finding""#)
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let findings = Paginator::new(findings, total as u64, ADMIN_PER_PAGE, page);

    Ok(inertia::render("Admin/Findings", props! { user => user, findings }))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TraceRow {
    #[db(rename = "serviceName")]
    pub service_name: String,
    #[db(rename = "deploymentId")]
    pub deployment_id: String,
    pub sequence: i32,
    pub message: String,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

pub async fn traces(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let (page, offset) = page_window();
    let traces = db::query!(
        r#"SELECT s."name" AS "serviceName", b."deploymentId", b."sequence", b."message", b."createdAt"
           FROM "build_log" b
           JOIN "deployment" d ON d."id" = b."deploymentId"
           JOIN "service" s ON s."id" = d."serviceId"
           ORDER BY b."createdAt" DESC, b."sequence" DESC LIMIT {ADMIN_PER_PAGE} OFFSET {offset}"#
    )
    .select_as::<TraceRow>()
    .await?;
    let total = db::query!(r#"SELECT count(*) FROM "build_log""#)
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let traces = Paginator::new(traces, total as u64, ADMIN_PER_PAGE, page);

    Ok(inertia::render("Admin/Traces", props! { user => user, traces }))
}

#[derive(Clone, Debug, serde::Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AbuseRow {
    pub id: String,
    #[db(rename = "targetUrl")]
    pub target_url: String,
    pub category: String,
    pub status: String,
    #[db(rename = "reporterEmail")]
    pub reporter_email: Option<String>,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
}

pub async fn abuse_reports(user: Authenticated<User>, Query(search): Query<AdminSearch>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let (page, offset) = page_window();
    let reports = db::query!(
        r#"SELECT "id", "targetUrl", "category", "status", "reporterEmail", "createdAt"
           FROM "abuse_report" ORDER BY "createdAt" DESC LIMIT {ADMIN_PER_PAGE} OFFSET {offset}"#
    )
    .select_as::<AbuseRow>()
    .await?;
    let total = db::query!(r#"SELECT count(*) FROM "abuse_report""#)
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let reports = Paginator::new(reports, total as u64, ADMIN_PER_PAGE, page);
    let resources = if search.q.trim().is_empty() {
        Vec::new()
    } else {
        crate::platform::suspensions::list_admin_resources(&search.q).await?
    };

    Ok(inertia::render(
        "Admin/AbuseReports",
        props! {
            user => user,
            reports,
            resources,
            query => search.q,
        },
    ))
}

#[laravel::query]
pub struct AdminSearch {
    #[default]
    pub q: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct SuspensionForm {
    #[validate(required)]
    pub action: String,
}

/// Suspends or restores one Service from the abuse queue. The platform module
/// owns the ordering with the Node Agent; the handler only checks the admin
/// gate and records who did it.
pub async fn service_suspension(
    user: Authenticated<User>,
    Params(service_id): Params<String>,
    input: laravel::validation::ValidRequest<SuspensionForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    require_admin(user)?;

    match input.action.as_str() {
        "suspend" => {
            crate::platform::suspensions::suspend_service(&service_id).await?;
            crate::platform::audit::record_platform(
                "platform.service.suspended",
                &user.id,
                serde_json::json!({ "serviceId": service_id }),
            )
            .await?;
        }
        "unsuspend" => {
            crate::platform::suspensions::unsuspend_service(&service_id, false).await?;
            crate::platform::audit::record_platform(
                "platform.service.unsuspended",
                &user.id,
                serde_json::json!({ "serviceId": service_id }),
            )
            .await?;
        }
        _ => laravel::abort!(400, "The action must be suspend or unsuspend."),
    }

    Ok(Redirect::to("/admin/abuse-reports"))
}

pub async fn organization_suspension(
    user: Authenticated<User>,
    Params(organization_id): Params<String>,
    input: laravel::validation::ValidRequest<SuspensionForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    require_admin(user)?;

    match input.action.as_str() {
        "suspend" => {
            crate::platform::suspensions::suspend_organization(&organization_id).await?;
            crate::platform::audit::record_platform(
                "platform.organization.suspended",
                &user.id,
                serde_json::json!({ "organizationId": organization_id }),
            )
            .await?;
        }
        "unsuspend" => {
            crate::platform::suspensions::unsuspend_organization(&organization_id).await?;
            crate::platform::audit::record_platform(
                "platform.organization.unsuspended",
                &user.id,
                serde_json::json!({ "organizationId": organization_id }),
            )
            .await?;
        }
        _ => laravel::abort!(400, "The action must be suspend or unsuspend."),
    }

    Ok(Redirect::to("/admin/abuse-reports"))
}

pub async fn status(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let migrations = db::table("migrations").count().await?;
    let nodes = db::query!(
        r#"SELECT "id", "name", "status", "lastSeenAt", "capacity"
           FROM "node" ORDER BY "name""#
    )
    .select_as::<NodeSummary>()
    .await?;
    let incidents =
        db::query!(r#"SELECT count(*)::bigint AS "count" FROM "admin_incident" WHERE "status" <> 'resolved'"#)
            .scalar::<i64>()
            .await?
            .unwrap_or(0);

    Ok(inertia::render(
        "Admin/Status",
        props! {
            user => user,
            database => "ok",
            migrations => if migrations > 0 { "ok" } else { "pending" },
            nodes,
            open_incidents => incidents,
        },
    ))
}

pub async fn settings(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    let email = db::query!(
        r#"SELECT "provider", "enabled", "priority", "fromEmail", "fromName",
                  "usedMonth", "monthlyLimit", "usedDay", "dailyLimit", "lastError"
           FROM "email_provider" ORDER BY "priority""#
    )
    .select_as::<EmailProvider>()
    .await?;

    let oauth = db::query!(
        r#"SELECT "provider", "clientId", true AS "configured", "updatedAt"
           FROM "oauth_provider_config" ORDER BY "provider""#
    )
    .select_as::<OAuthProvider>()
    .await?;

    let mail_driver = std::env::var("MAIL_MAILER").unwrap_or_else(|_| "log".to_owned());
    let app_url = std::env::var("APP_URL").unwrap_or_else(|_| "http://localhost".to_owned());
    let outbox = crate::platform::mailer::list_outbox(30).await?;

    Ok(inertia::render(
        "Admin/Settings",
        props! {
            user => user,
            email,
            oauth,
            mail_driver,
            app_url,
            outbox,
        },
    ))
}

/// Requeues one failed delivery. The scheduled worker picks it up on its next
/// pass, so this never contacts a provider inside the request.
pub async fn outbox_retry(user: Authenticated<User>, Params(email_id): Params<String>) -> laravel::Result<Redirect> {
    let user = &*user;
    require_admin(user)?;

    crate::platform::mailer::retry(&email_id).await?;
    crate::platform::audit::record_platform(
        "platform.email.outbox_retried",
        &user.id,
        serde_json::json!({ "emailId": email_id }),
    )
    .await?;

    Ok(Redirect::to("/admin/settings"))
}

#[laravel::input]
#[validate(anyone)]
pub struct AbuseStatusForm {
    #[validate(required)]
    pub status: String,
}

pub async fn abuse_update(
    user: Authenticated<User>,
    Params(report_id): Params<String>,
    input: laravel::validation::ValidRequest<AbuseStatusForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    require_admin(user)?;

    crate::platform::abuse::set_status(&report_id, &input.status, &user.id).await?;

    Ok(Redirect::to("/admin/abuse-reports"))
}

#[laravel::input]
#[validate(anyone)]
pub struct IncidentForm {
    #[validate(required)]
    pub title: String,
    #[validate(required)]
    pub severity: String,
    pub status: Option<String>,
    pub services: Option<String>,
    pub message: Option<String>,
}

pub async fn incident_store(
    user: Authenticated<User>,
    input: laravel::validation::ValidRequest<IncidentForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    require_admin(user)?;

    let services = input
        .services
        .as_deref()
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .collect::<Vec<_>>();

    crate::platform::incidents::create(
        &input.title,
        &input.severity,
        input.status.as_deref().unwrap_or("investigating"),
        &services,
        input.message.as_deref(),
        &user.id,
    )
    .await?;

    Ok(Redirect::to("/admin/incidents"))
}

#[laravel::input]
#[validate(anyone)]
pub struct IncidentStatusForm {
    #[validate(required)]
    pub status: String,
}

pub async fn incident_update(
    user: Authenticated<User>,
    Params(incident_id): Params<String>,
    input: laravel::validation::ValidRequest<IncidentStatusForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    require_admin(user)?;

    crate::platform::incidents::update_status(&incident_id, &input.status, &user.id).await?;

    Ok(Redirect::to("/admin/incidents"))
}
