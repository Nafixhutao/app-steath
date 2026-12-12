use laravel::db::{self, col};
use laravel::errors::Status;

/// Resource limits from the platform spec. They live in one module so the
/// handlers and the UI read the same numbers.
#[derive(Clone, Copy, Debug)]
pub struct Quotas;

impl Quotas {
    pub const PROJECTS_PER_ORGANIZATION: i64 = 3;
    pub const SERVICES_PER_PROJECT: i64 = 2;
    pub const SERVICES_PER_ORGANIZATION: i64 = 5;
    pub const DATABASES_PER_PROJECT: i64 = 1;
    pub const BUCKETS_PER_PROJECT: i64 = 3;
    pub const CPU_PER_SERVICE: f64 = 0.5;
    pub const MEMORY_MB_PER_SERVICE: i32 = 512;
    pub const VOLUME_MB_PER_SERVICE: i32 = 1024;
    pub const DATABASE_STORAGE_MB: i32 = 1024;
    pub const BUCKET_STORAGE_MB: i32 = 1024;
    pub const LOG_RETENTION_DAYS: i64 = 7;
}

/// A Quota rejection carries the numbers the UI shows next to the limit.
#[derive(Debug, thiserror::Error, Status)]
#[error("The {resource} quota is exhausted: this {scope} uses {usage} of the {limit} allowed.")]
#[status(409)]
pub struct QuotaExceeded {
    pub resource: &'static str,
    pub scope: &'static str,
    pub limit: i64,
    pub usage: i64,
}

pub async fn assert_project_slot(organization_id: &str) -> laravel::Result<()> {
    let usage = db::table("project")
        .filter(col("organizationId").eq(organization_id))
        .count()
        .await? as i64;

    if usage >= Quotas::PROJECTS_PER_ORGANIZATION {
        return Err(QuotaExceeded {
            resource: "Project",
            scope: "Organization",
            limit: Quotas::PROJECTS_PER_ORGANIZATION,
            usage,
        }
        .into());
    }

    Ok(())
}

pub async fn assert_service_slot(organization_id: &str, project_id: &str) -> laravel::Result<()> {
    let project_usage = db::table("service")
        .filter(col("projectId").eq(project_id) & col("previewOfServiceId").is_null())
        .count()
        .await? as i64;

    if project_usage >= Quotas::SERVICES_PER_PROJECT {
        return Err(QuotaExceeded {
            resource: "Service",
            scope: "Project",
            limit: Quotas::SERVICES_PER_PROJECT,
            usage: project_usage,
        }
        .into());
    }

    let organization_usage = db::query!(
        r#"SELECT count(*) AS "count"
           FROM "service" s
           JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id}
             AND s."previewOfServiceId" IS NULL"#
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);

    if organization_usage >= Quotas::SERVICES_PER_ORGANIZATION {
        return Err(QuotaExceeded {
            resource: "Service",
            scope: "Organization",
            limit: Quotas::SERVICES_PER_ORGANIZATION,
            usage: organization_usage,
        }
        .into());
    }

    Ok(())
}

pub async fn assert_database_slot(project_id: &str) -> laravel::Result<()> {
    let usage = db::table("database")
        .filter(col("projectId").eq(project_id))
        .count()
        .await? as i64;

    if usage >= Quotas::DATABASES_PER_PROJECT {
        return Err(QuotaExceeded {
            resource: "Database",
            scope: "Project",
            limit: Quotas::DATABASES_PER_PROJECT,
            usage,
        }
        .into());
    }

    Ok(())
}

pub async fn assert_bucket_slot(project_id: &str) -> laravel::Result<()> {
    let usage = db::table("storage_bucket")
        .filter(col("projectId").eq(project_id))
        .count()
        .await? as i64;

    if usage >= Quotas::BUCKETS_PER_PROJECT {
        return Err(QuotaExceeded {
            resource: "Bucket",
            scope: "Project",
            limit: Quotas::BUCKETS_PER_PROJECT,
            usage,
        }
        .into());
    }

    Ok(())
}
