use laravel::db::{self, col};
use laravel::model::create;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::models::{DatabaseInstance, Project};
use crate::platform::audit;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::quota;
use crate::platform::slug::{MAX_SLUG_LENGTH, slugify};

const MAX_NAME_LENGTH: usize = 80;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub service_count: i64,
    pub database_count: i64,
    pub database_engine: Option<String>,
    pub status: &'static str,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

pub fn validate_name(value: &str) -> laravel::Result<String> {
    let name = value.trim();
    if name.is_empty() {
        return Err(invalid("The Project name is required."));
    }
    if name.chars().count() > MAX_NAME_LENGTH {
        return Err(invalid(format!(
            "The Project name must be at most {MAX_NAME_LENGTH} characters."
        )));
    }
    Ok(name.to_owned())
}

pub fn validate_slug(value: Option<&str>, fallback_name: &str) -> laravel::Result<String> {
    let slug = match value.map(str::trim).filter(|slug| !slug.is_empty()) {
        Some(slug) => slug.to_lowercase(),
        None => slugify(fallback_name),
    };

    if slug.is_empty() {
        return Err(invalid(
            "The Project slug is required and must contain a letter or digit.",
        ));
    }

    if slug.len() > MAX_SLUG_LENGTH
        || !slug
            .split('-')
            .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()))
        || slug.starts_with('-')
        || slug.ends_with('-')
    {
        return Err(invalid(format!(
            "The Project slug must be lowercase letters, digits, and single hyphens, at most {MAX_SLUG_LENGTH} characters."
        )));
    }

    Ok(slug)
}

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidInput(message.into()))
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidInput(pub String);

async fn summarize(project: Project) -> laravel::Result<ProjectSummary> {
    let service_count = db::table("service")
        .filter(col("projectId").eq(&project.id) & col("previewOfServiceId").is_null())
        .count()
        .await? as i64;

    let databases = DatabaseInstance::query()
        .filter(DatabaseInstance::project_id.eq(&project.id))
        .get()
        .await?;

    Ok(ProjectSummary {
        id: project.id,
        name: project.name,
        slug: project.slug,
        service_count,
        database_count: databases.len() as i64,
        database_engine: databases.first().map(|database| database.engine.clone()),
        status: if service_count == 0 && databases.is_empty() {
            "empty"
        } else {
            "active"
        },
        created_at: project.created_at,
        updated_at: project.updated_at,
    })
}

pub async fn list(organization_id: &str) -> laravel::Result<Vec<ProjectSummary>> {
    let projects = Project::query()
        .filter(Project::organization_id.eq(organization_id))
        .order_by(Project::created_at)
        .order_by(Project::id)
        .get()
        .await?;

    let mut summaries = Vec::with_capacity(projects.len());
    for project in projects {
        summaries.push(summarize(project).await?);
    }

    Ok(summaries)
}

pub async fn get(organization_id: &str, project_id: &str) -> laravel::Result<ProjectSummary> {
    let project = Project::query()
        .filter(Project::organization_id.eq(organization_id))
        .filter(Project::id.eq(project_id))
        .first()
        .await?
        .or_abort(404)?;

    summarize(project).await
}

pub async fn create_project(
    organization_id: &str,
    actor_user_id: &str,
    name: &str,
    slug: Option<&str>,
) -> laravel::Result<ProjectSummary> {
    let name = validate_name(name)?;
    let slug = validate_slug(slug, &name)?;

    let project = db::transaction(async |_| {
        // Serialize Project creation per Organization so two concurrent
        // requests cannot both observe a free slot and exceed the Quota.
        db::query!("SELECT pg_advisory_xact_lock(hashtext({organization_id}))")
            .statement()
            .await?;

        quota::assert_project_slot(organization_id).await?;

        let existing = db::table("project")
            .filter(col("organizationId").eq(organization_id) & col("slug").eq(&slug))
            .exists()
            .await?;

        if existing {
            return Err(laravel::Error::from(Conflict(format!(
                "This Organization already has a Project with slug \"{slug}\"."
            ))));
        }

        create!(Project {
            id: str::uuid().to_string(),
            organization_id: organization_id.to_owned(),
            name,
            slug,
        })
        .await
    })
    .await?;

    audit::record(
        "project.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project.id, "name": project.name, "slug": project.slug }),
    )
    .await?;

    summarize(project).await
}

pub async fn update_project(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    name: Option<&str>,
    slug: Option<&str>,
) -> laravel::Result<ProjectSummary> {
    let current = get(organization_id, project_id).await?;

    let next_name = match name {
        Some(name) => validate_name(name)?,
        None => current.name.clone(),
    };

    let next_slug = match slug {
        Some(slug) => validate_slug(Some(slug), &next_name)?,
        None => current.slug.clone(),
    };

    if next_slug != current.slug {
        let taken = db::table("project")
            .filter(col("organizationId").eq(organization_id) & col("slug").eq(&next_slug) & col("id").ne(project_id))
            .exists()
            .await?;

        if taken {
            return Err(laravel::Error::from(Conflict(format!(
                "This Organization already has a Project with slug \"{next_slug}\"."
            ))));
        }
    }

    let project = Project::query()
        .filter(Project::organization_id.eq(organization_id))
        .filter(Project::id.eq(project_id))
        .first()
        .await?
        .or_abort(404)?;

    let mut project = project;
    laravel::model::update!(project {
        name: next_name,
        slug: next_slug,
    })
    .await?;

    audit::record(
        "project.updated",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project.id, "name": project.name, "slug": project.slug }),
    )
    .await?;

    summarize(project).await
}

/// Node-level resources belonging to one or more Projects, captured before a
/// cascading SQL delete so they can be removed from the Node Agent afterwards.
pub(crate) struct NodeResources {
    custom_domains: Vec<(String, String)>,
    building_deployment_ids: Vec<String>,
    service_ids: Vec<String>,
    volume_names: Vec<String>,
    database_ids: Vec<String>,
    bucket_names: Vec<String>,
}

pub(crate) async fn snapshot_node_resources(project_ids: &[String]) -> laravel::Result<NodeResources> {
    #[derive(laravel::db::FromRow)]
    struct IdRow {
        id: String,
    }

    #[derive(laravel::db::FromRow)]
    struct DomainRow {
        #[db(rename = "serviceId")]
        service_id: String,
        hostname: String,
    }

    #[derive(laravel::db::FromRow)]
    struct NameRow {
        name: String,
    }

    let mut resources = NodeResources {
        custom_domains: Vec::new(),
        building_deployment_ids: Vec::new(),
        service_ids: Vec::new(),
        volume_names: Vec::new(),
        database_ids: Vec::new(),
        bucket_names: Vec::new(),
    };

    for project_id in project_ids {
        let domains = db::query!(
            r#"SELECT cd."serviceId", cd."hostname"
               FROM "custom_domain" cd
               JOIN "service" s ON s."id" = cd."serviceId"
               WHERE s."projectId" = {project_id}"#
        )
        .select_as::<DomainRow>()
        .await?;
        resources
            .custom_domains
            .extend(domains.into_iter().map(|row| (row.service_id, row.hostname)));

        let building_deployments = db::query!(
            r#"SELECT d."id"
               FROM "deployment" d
               JOIN "service" s ON s."id" = d."serviceId"
               WHERE s."projectId" = {project_id} AND d."status" = 'building'"#
        )
        .select_as::<IdRow>()
        .await?;
        resources
            .building_deployment_ids
            .extend(building_deployments.into_iter().map(|row| row.id));

        let services = db::query!(r#"SELECT "id" FROM "service" WHERE "projectId" = {project_id}"#)
            .select_as::<IdRow>()
            .await?;
        resources.service_ids.extend(services.into_iter().map(|row| row.id));

        let volumes = db::query!(
            r#"SELECT v."dockerVolumeName" AS "name"
               FROM "volume" v
               JOIN "service" s ON s."id" = v."serviceId"
               WHERE s."projectId" = {project_id}"#
        )
        .select_as::<NameRow>()
        .await?;
        resources.volume_names.extend(volumes.into_iter().map(|row| row.name));

        let databases = db::query!(r#"SELECT "id" FROM "database" WHERE "projectId" = {project_id}"#)
            .select_as::<IdRow>()
            .await?;
        resources.database_ids.extend(databases.into_iter().map(|row| row.id));

        let buckets =
            db::query!(r#"SELECT "objectName" AS "name" FROM "storage_bucket" WHERE "projectId" = {project_id}"#)
                .select_as::<NameRow>()
                .await?;
        resources.bucket_names.extend(buckets.into_iter().map(|row| row.name));
    }

    Ok(resources)
}

/// Best-effort cleanup on the healthy Node Agent after SQL deletion so deleted
/// Projects and Organizations do not leave orphaned containers, databases,
/// volumes, buckets, or Caddy routes behind.
pub(crate) async fn cleanup_node_resources(resources: NodeResources) -> laravel::Result<()> {
    let is_empty = resources.custom_domains.is_empty()
        && resources.building_deployment_ids.is_empty()
        && resources.service_ids.is_empty()
        && resources.volume_names.is_empty()
        && resources.database_ids.is_empty()
        && resources.bucket_names.is_empty();
    if is_empty {
        return Ok(());
    }

    let Some(node) = nodes::healthy().await? else {
        tracing::warn!("node cleanup skipped because no healthy Node Agent is reachable");
        return Ok(());
    };

    for build_id in &resources.building_deployment_ids {
        if !matches!(
            node_agent::cancel_build(&node, build_id).await,
            node_agent::Reply::Accepted(_)
        ) {
            tracing::warn!(build_id = %build_id, "best-effort build cancellation failed during delete");
        }
    }
    for (service_id, hostname) in &resources.custom_domains {
        if !matches!(
            node_agent::remove_hostname(&node, service_id, hostname).await,
            node_agent::Reply::Accepted(_)
        ) {
            tracing::warn!(service_id = %service_id, hostname = %hostname, "best-effort hostname cleanup failed");
        }
    }
    for service_id in &resources.service_ids {
        if !matches!(
            node_agent::remove_service(&node, service_id).await,
            node_agent::Reply::Accepted(_)
        ) {
            tracing::warn!(service_id = %service_id, "best-effort service container cleanup failed");
        }
    }
    for volume_name in &resources.volume_names {
        if !matches!(
            node_agent::remove_volume(&node, volume_name).await,
            node_agent::Reply::Accepted(_)
        ) {
            tracing::warn!(volume = %volume_name, "best-effort volume cleanup failed");
        }
    }
    for database_id in &resources.database_ids {
        if !matches!(
            node_agent::remove_database(&node, database_id).await,
            node_agent::Reply::Accepted(_)
        ) {
            tracing::warn!(database_id = %database_id, "best-effort database cleanup failed");
        }
    }
    for bucket_name in &resources.bucket_names {
        if !matches!(
            node_agent::remove_storage_bucket(&node, bucket_name).await,
            node_agent::Reply::Accepted(_)
        ) {
            tracing::warn!(bucket = %bucket_name, "best-effort storage bucket cleanup failed");
        }
    }

    Ok(())
}

pub async fn delete_project(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    confirmation: &str,
) -> laravel::Result<ProjectSummary> {
    let current = get(organization_id, project_id).await?;

    if confirmation.trim().is_empty() {
        return Err(invalid("Confirmation of the Project name is required."));
    }

    if confirmation.trim() != current.name {
        return Err(invalid("The confirmation text does not match the Project name."));
    }

    let resources = snapshot_node_resources(&[project_id.to_owned()]).await?;

    db::table("project")
        .filter(col("organizationId").eq(organization_id) & col("id").eq(project_id))
        .delete()
        .await?;

    cleanup_node_resources(resources).await?;

    audit::record(
        "project.deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": current.id, "name": current.name, "slug": current.slug }),
    )
    .await?;

    Ok(current)
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(409)]
pub struct Conflict(pub String);
