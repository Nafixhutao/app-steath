use std::collections::HashMap;

use laravel::db;
use serde::Serialize;

use crate::platform::node_agent::{self, Reply};
use crate::platform::nodes;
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

#[derive(Debug, laravel::db::FromRow)]
struct ServiceSnapshotRow {
    #[db(rename = "serviceId")]
    service_id: String,
    #[db(rename = "cpuUsage")]
    cpu_usage: f64,
    #[db(rename = "memoryUsageMb")]
    memory_usage_mb: i32,
    #[db(rename = "volumeUsageMb")]
    volume_usage_mb: i32,
    #[db(rename = "capturedAt")]
    captured_at: String,
}

#[derive(Debug, laravel::db::FromRow)]
struct DatabaseSnapshotRow {
    #[db(rename = "databaseId")]
    database_id: String,
    #[db(rename = "databaseUsageMb")]
    database_usage_mb: i32,
    #[db(rename = "capturedAt")]
    captured_at: String,
}

/// Samples current Service and Database usage from healthy nodes into `usage_snapshot`.
pub async fn collect_snapshots() -> laravel::Result<usize> {
    let Some(node) = nodes::healthy().await? else {
        return Ok(0);
    };

    let report = match node_agent::read_usage(&node).await {
        Reply::Accepted(report) => report,
        Reply::Refused(_) | Reply::Unreachable => return Ok(0),
    };

    let captured_at = &report.captured_at;
    let mut stored = 0;

    #[derive(laravel::db::FromRow)]
    struct ServiceMeta {
        #[db(rename = "organizationId")]
        organization_id: String,
        #[db(rename = "projectId")]
        project_id: String,
    }

    for entry in &report.services {
        let service_id = &entry.service_id;
        let Some(meta) = db::query!(
            r#"SELECT p."organizationId", s."projectId"
               FROM "service" s
               JOIN "project" p ON p."id" = s."projectId"
               WHERE s."id" = {service_id}"#
        )
        .select_one_as::<ServiceMeta>()
        .await?
        else {
            continue;
        };

        let organization_id = &meta.organization_id;
        let project_id = &meta.project_id;
        let cpu = entry.cpu_usage;
        let memory_mb = entry.memory_usage_mb.max(0) as i32;
        let volume_mb = entry.volume_usage_mb.max(0) as i32;

        db::query!(
            r#"INSERT INTO "usage_snapshot"
                 ("organizationId", "projectId", "serviceId", "cpuUsage",
                  "memoryUsageMb", "volumeUsageMb", "capturedAt")
               VALUES ({organization_id}, {project_id}, {service_id},
                       ({cpu}::float8)::numeric(8,4), {memory_mb}, {volume_mb},
                       {captured_at}::timestamptz)"#
        )
        .insert()
        .await?;
        stored += 1;
    }

    #[derive(laravel::db::FromRow)]
    struct DatabaseMeta {
        id: String,
        #[db(rename = "organizationId")]
        organization_id: String,
        #[db(rename = "projectId")]
        project_id: String,
    }

    for entry in &report.databases {
        let database_name = &entry.database_name;
        let Some(meta) = db::query!(
            r#"SELECT d."id", p."organizationId", d."projectId"
               FROM "database" d
               JOIN "project" p ON p."id" = d."projectId"
               WHERE d."databaseName" = {database_name}"#
        )
        .select_one_as::<DatabaseMeta>()
        .await?
        else {
            continue;
        };

        let database_id = &meta.id;
        let organization_id = &meta.organization_id;
        let project_id = &meta.project_id;
        let usage_mb = entry.usage_mb.max(0) as i32;

        db::query!(
            r#"INSERT INTO "usage_snapshot"
                 ("organizationId", "projectId", "databaseId", "databaseUsageMb", "capturedAt")
               VALUES ({organization_id}, {project_id}, {database_id}, {usage_mb},
                       {captured_at}::timestamptz)"#
        )
        .insert()
        .await?;
        stored += 1;
    }

    Ok(stored)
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

    let service_snapshots = db::query!(
        r#"SELECT DISTINCT ON ("serviceId")
             "serviceId", ("cpuUsage"::float8) AS "cpuUsage",
             "memoryUsageMb", "volumeUsageMb",
             to_char("capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "capturedAt"
           FROM "usage_snapshot"
           WHERE "organizationId" = {organization_id} AND "serviceId" IS NOT NULL
           ORDER BY "serviceId", "capturedAt" DESC"#
    )
    .select_as::<ServiceSnapshotRow>()
    .await?;

    let database_snapshots = db::query!(
        r#"SELECT DISTINCT ON ("databaseId")
             "databaseId", "databaseUsageMb",
             to_char("capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "capturedAt"
           FROM "usage_snapshot"
           WHERE "organizationId" = {organization_id} AND "databaseId" IS NOT NULL
           ORDER BY "databaseId", "capturedAt" DESC"#
    )
    .select_as::<DatabaseSnapshotRow>()
    .await?;

    let mut latest_captured_at: Option<String> = None;
    for row in &service_snapshots {
        if latest_captured_at
            .as_ref()
            .is_none_or(|current| row.captured_at > *current)
        {
            latest_captured_at = Some(row.captured_at.clone());
        }
    }
    for row in &database_snapshots {
        if latest_captured_at
            .as_ref()
            .is_none_or(|current| row.captured_at > *current)
        {
            latest_captured_at = Some(row.captured_at.clone());
        }
    }

    let service_map: HashMap<String, ServiceSnapshotRow> = service_snapshots
        .into_iter()
        .map(|row| (row.service_id.clone(), row))
        .collect();
    let database_map: HashMap<String, DatabaseSnapshotRow> = database_snapshots
        .into_iter()
        .map(|row| (row.database_id.clone(), row))
        .collect();

    let service_count = services.len() as i64;
    let database_count = databases.len() as i64;

    let mut total_cpu = 0.0_f64;
    let mut total_memory_mb = 0_i32;
    let mut total_volume_mb = 0_i32;
    let mut saw_service_usage = false;

    let service_items: Vec<ServiceUsage> = services
        .into_iter()
        .map(|row| {
            let mut item = ServiceUsage::from(row);
            if let Some(snap) = service_map.get(&item.id) {
                saw_service_usage = true;
                total_cpu += snap.cpu_usage;
                total_memory_mb = total_memory_mb.saturating_add(snap.memory_usage_mb);
                total_volume_mb = total_volume_mb.saturating_add(snap.volume_usage_mb);
                item.cpu_usage = Some(snap.cpu_usage);
                item.memory_usage_mb = Some(snap.memory_usage_mb);
                item.volume_usage_mb = Some(snap.volume_usage_mb);
            }
            item
        })
        .collect();

    let mut total_database_mb = 0_i32;
    let mut saw_database_usage = false;

    let database_items: Vec<DatabaseUsage> = databases
        .into_iter()
        .map(|row| {
            let mut item = DatabaseUsage::from(row);
            if let Some(snap) = database_map.get(&item.id) {
                saw_database_usage = true;
                total_database_mb = total_database_mb.saturating_add(snap.database_usage_mb);
                item.usage_mb = Some(snap.database_usage_mb);
                item.over_quota = snap.database_usage_mb > item.storage_limit_mb;
            }
            item
        })
        .collect();

    Ok(OrganizationUsage {
        captured_at: latest_captured_at,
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
            cpu: saw_service_usage.then_some(total_cpu),
            memory_mb: saw_service_usage.then_some(total_memory_mb),
            volume_mb: saw_service_usage.then_some(total_volume_mb),
            database_mb: saw_database_usage.then_some(total_database_mb),
        },
        projects: projects.into_iter().map(Into::into).collect(),
        services: service_items,
        databases: database_items,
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
