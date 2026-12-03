use laravel::db;
use serde::Serialize;

use crate::platform::quota::Quotas;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Count {
    pub used: i64,
    pub limit: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceUsage {
    pub id: String,
    pub name: String,
    pub project_id: String,
    pub project_name: String,
    pub status: String,
    pub cpu_usage: Option<f64>,
    pub cpu_limit: f64,
    pub memory_usage_mb: Option<i32>,
    pub memory_limit_mb: i32,
    pub volume_usage_mb: Option<i32>,
    pub volume_limit_mb: i32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUsage {
    pub id: String,
    pub name: String,
    pub service_count: i64,
    pub service_limit: i64,
    pub database_count: i64,
    pub database_limit: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseUsage {
    pub id: String,
    pub project_id: String,
    pub project_name: String,
    pub engine: String,
    pub version: String,
    pub status: String,
    pub usage_mb: Option<i32>,
    pub storage_limit_mb: i32,
    pub over_quota: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub projects_per_organization: i64,
    pub services_per_project: i64,
    pub services_per_organization: i64,
    pub databases_per_project: i64,
    pub cpu_per_service: f64,
    pub memory_mb_per_service: i32,
    pub volume_mb_per_service: i32,
    pub database_storage_mb: i32,
    pub build_concurrency_per_node: i64,
    pub log_retention_days: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationUsage {
    pub captured_at: Option<String>,
    pub limits: Limits,
    pub counts: Counts,
    pub totals: Totals,
    pub projects: Vec<ProjectUsage>,
    pub services: Vec<ServiceUsage>,
    pub databases: Vec<DatabaseUsage>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub projects: Count,
    pub services: Count,
    pub databases: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub cpu: Option<f64>,
    pub memory_mb: Option<i32>,
    pub volume_mb: Option<i32>,
    pub database_mb: Option<i32>,
}

pub async fn organization_usage(organization_id: &str) -> laravel::Result<OrganizationUsage> {
    let projects = db::query!(
        r#"SELECT p."id", p."name",
             (SELECT count(*) FROM "service" s
               WHERE s."projectId" = p."id" AND s."previewOfServiceId" IS NULL)::bigint AS "serviceCount",
             (SELECT count(*) FROM "database" d WHERE d."projectId" = p."id")::bigint AS "databaseCount"
           FROM "project" p
           WHERE p."organizationId" = {organization_id}
           ORDER BY p."createdAt", p."id""#
    )
    .select_as::<ProjectUsageIndex>()
    .await?;

    let services = db::query!(
        r#"SELECT s."id", s."name", s."projectId", p."name" AS "projectName", s."status",
             s."cpuLimit"::float8 AS "cpuLimit", s."memoryLimitMb"
           FROM "service" s JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id} AND s."previewOfServiceId" IS NULL
           ORDER BY s."createdAt", s."id""#
    )
    .select_as::<ServiceUsageIndex>()
    .await?;

    let databases = db::query!(
        r#"SELECT d."id", d."projectId", p."name" AS "projectName", d."engine", d."version", d."status", d."storageLimitMb"
           FROM "database" d JOIN "project" p ON p."id" = d."projectId"
           WHERE p."organizationId" = {organization_id}
           ORDER BY d."createdAt", d."id""#
    )
    .select_as::<DatabaseUsageIndex>()
    .await?;

    let service_count = services.len() as i64;
    let database_count = databases.len() as i64;

    Ok(OrganizationUsage {
        captured_at: None,
        limits: Limits {
            projects_per_organization: Quotas::PROJECTS_PER_ORGANIZATION,
            services_per_project: Quotas::SERVICES_PER_PROJECT,
            services_per_organization: Quotas::SERVICES_PER_ORGANIZATION,
            databases_per_project: Quotas::DATABASES_PER_PROJECT,
            cpu_per_service: Quotas::CPU_PER_SERVICE,
            memory_mb_per_service: Quotas::MEMORY_MB_PER_SERVICE,
            volume_mb_per_service: Quotas::VOLUME_MB_PER_SERVICE,
            database_storage_mb: Quotas::DATABASE_STORAGE_MB,
            build_concurrency_per_node: 1,
            log_retention_days: Quotas::LOG_RETENTION_DAYS,
        },
        counts: Counts {
            projects: Count {
                used: projects.len() as i64,
                limit: Quotas::PROJECTS_PER_ORGANIZATION,
            },
            services: Count {
                used: service_count,
                limit: Quotas::SERVICES_PER_ORGANIZATION,
            },
            databases: database_count,
        },
        totals: Totals {
            cpu: None,
            memory_mb: None,
            volume_mb: None,
            database_mb: None,
        },
        projects: projects.into_iter().map(Into::into).collect(),
        services: services.into_iter().map(Into::into).collect(),
        databases: databases.into_iter().map(Into::into).collect(),
    })
}

#[derive(Debug, laravel::db::FromRow)]
struct ProjectUsageIndex {
    id: String,
    name: String,
    #[db(rename = "serviceCount")]
    service_count: i64,
    #[db(rename = "databaseCount")]
    database_count: i64,
}

impl From<ProjectUsageIndex> for ProjectUsage {
    fn from(row: ProjectUsageIndex) -> Self {
        Self {
            id: row.id,
            name: row.name,
            service_count: row.service_count,
            service_limit: Quotas::SERVICES_PER_PROJECT,
            database_count: row.database_count,
            database_limit: Quotas::DATABASES_PER_PROJECT,
        }
    }
}

#[derive(Debug, laravel::db::FromRow)]
struct ServiceUsageIndex {
    id: String,
    name: String,
    #[db(rename = "projectId")]
    project_id: String,
    #[db(rename = "projectName")]
    project_name: String,
    status: String,
    #[db(rename = "cpuLimit")]
    cpu_limit: f64,
    #[db(rename = "memoryLimitMb")]
    memory_limit_mb: i32,
}

impl From<ServiceUsageIndex> for ServiceUsage {
    fn from(row: ServiceUsageIndex) -> Self {
        Self {
            id: row.id,
            name: row.name,
            project_id: row.project_id,
            project_name: row.project_name,
            status: row.status,
            cpu_usage: None,
            cpu_limit: row.cpu_limit,
            memory_usage_mb: None,
            memory_limit_mb: row.memory_limit_mb,
            volume_usage_mb: None,
            volume_limit_mb: Quotas::VOLUME_MB_PER_SERVICE,
        }
    }
}

#[derive(Debug, laravel::db::FromRow)]
struct DatabaseUsageIndex {
    id: String,
    #[db(rename = "projectId")]
    project_id: String,
    #[db(rename = "projectName")]
    project_name: String,
    engine: String,
    version: String,
    status: String,
    #[db(rename = "storageLimitMb")]
    storage_limit_mb: i32,
}

impl From<DatabaseUsageIndex> for DatabaseUsage {
    fn from(row: DatabaseUsageIndex) -> Self {
        Self {
            id: row.id,
            project_id: row.project_id,
            project_name: row.project_name,
            engine: row.engine,
            version: row.version,
            status: row.status,
            usage_mb: None,
            storage_limit_mb: row.storage_limit_mb,
            over_quota: false,
        }
    }
}
