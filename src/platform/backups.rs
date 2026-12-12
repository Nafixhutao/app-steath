use laravel::db;
use serde::Serialize;

/// How long a Backup is kept before retention removes it.
pub const RETENTION_DAYS: i64 = 7;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub id: String,
    pub target_type: String,
    pub target_name: String,
    pub project_name: Option<String>,
    pub status: String,
    pub storage_provider: Option<String>,
    pub size_bytes: i64,
    pub error_message: Option<String>,
    pub created_at: laravel::time::Timestamp,
    pub expires_at: laravel::time::Timestamp,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupList {
    pub backups: Vec<BackupSummary>,
    /// What a new Backup would use right now, so the page can warn when the only
    /// copy lives on the same disk as the platform.
    pub storage_provider: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreSummary {
    pub id: String,
    pub backup_id: Option<String>,
    pub target_type: String,
    pub target_name: String,
    pub project_name: Option<String>,
    pub status: String,
    pub error_message: Option<String>,
    pub created_at: laravel::time::Timestamp,
    pub started_at: Option<laravel::time::Timestamp>,
    pub finished_at: Option<laravel::time::Timestamp>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreList {
    pub restores: Vec<RestoreSummary>,
}

#[derive(laravel::db::FromRow)]
struct BackupRow {
    id: String,
    #[db(rename = "targetType")]
    target_type: String,
    #[db(rename = "status")]
    status: String,
    #[db(rename = "storageProvider")]
    storage_provider: Option<String>,
    #[db(rename = "sizeBytes")]
    size_bytes: i64,
    #[db(rename = "errorMessage")]
    error_message: Option<String>,
    #[db(rename = "createdAt")]
    created_at: laravel::time::Timestamp,
    #[db(rename = "expiresAt")]
    expires_at: laravel::time::Timestamp,
    #[db(rename = "projectName")]
    project_name: Option<String>,
    #[db(rename = "serviceName")]
    service_name: Option<String>,
    engine: Option<String>,
}

#[derive(laravel::db::FromRow)]
struct RestoreRow {
    id: String,
    #[db(rename = "backupId")]
    backup_id: Option<String>,
    #[db(rename = "targetType")]
    target_type: String,
    status: String,
    #[db(rename = "errorMessage")]
    error_message: Option<String>,
    #[db(rename = "createdAt")]
    created_at: laravel::time::Timestamp,
    #[db(rename = "startedAt")]
    started_at: Option<laravel::time::Timestamp>,
    #[db(rename = "finishedAt")]
    finished_at: Option<laravel::time::Timestamp>,
    #[db(rename = "projectName")]
    project_name: Option<String>,
    #[db(rename = "serviceName")]
    service_name: Option<String>,
    engine: Option<String>,
}

/// The name the dashboard shows for a Backup target and the string a Restore
/// asks the user to type. It lives here so the Backup list, the Restore list,
/// and the confirmation check can never disagree.
pub fn target_name(target_type: &str, service_name: Option<&str>, engine: Option<&str>) -> String {
    match target_type {
        "database" => {
            if engine == Some("mysql") {
                "MySQL Database".to_owned()
            } else {
                "PostgreSQL Database".to_owned()
            }
        }
        "volume" => format!("{} Volume", service_name.unwrap_or("Service")),
        _ => "Platform PostgreSQL".to_owned(),
    }
}

/// What a new Backup would use right now. It mirrors the old console: S3 needs a
/// complete set of credentials, otherwise the artifact stays on local disk.
pub fn storage_provider() -> String {
    let complete = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]
        .iter()
        .all(|key| {
            std::env::var(key)
                .map(|value| !value.trim().is_empty())
                .unwrap_or(false)
        });

    if complete { "s3" } else { "local" }.to_owned()
}

pub async fn list_backups(organization_id: &str) -> laravel::Result<BackupList> {
    let rows = db::query!(
        r#"SELECT b."id", b."targetType", b."status", b."storageProvider",
                  b."sizeBytes", b."errorMessage", b."createdAt", b."expiresAt",
                  p."name" AS "projectName", s."name" AS "serviceName", d."engine"
           FROM "backup" b
           LEFT JOIN "project" p ON p."id" = b."projectId"
           LEFT JOIN "volume" v
             ON b."targetType" = 'volume' AND v."dockerVolumeName" = b."targetId"
           LEFT JOIN "service" s ON s."id" = v."serviceId"
           LEFT JOIN "database" d
             ON b."targetType" = 'database' AND d."id" = b."targetId"
           WHERE b."organizationId" = {organization_id} OR b."organizationId" IS NULL
           ORDER BY b."createdAt" DESC"#
    )
    .select_as::<BackupRow>()
    .await?;

    let backups = rows
        .into_iter()
        .map(|row| BackupSummary {
            target_name: target_name(&row.target_type, row.service_name.as_deref(), row.engine.as_deref()),
            id: row.id,
            target_type: row.target_type,
            project_name: row.project_name,
            status: row.status,
            storage_provider: row.storage_provider,
            size_bytes: row.size_bytes,
            error_message: row.error_message,
            created_at: row.created_at,
            expires_at: row.expires_at,
        })
        .collect();

    Ok(BackupList {
        backups,
        storage_provider: storage_provider(),
    })
}

pub async fn list_restores(organization_id: &str) -> laravel::Result<RestoreList> {
    let rows = db::query!(
        r#"SELECT r."id", r."backupId", r."targetType", r."status", r."errorMessage",
                  r."createdAt", r."startedAt", r."finishedAt",
                  p."name" AS "projectName", s."name" AS "serviceName", d."engine"
           FROM "restore" r
           LEFT JOIN "project" p ON p."id" = r."projectId"
           LEFT JOIN "volume" v
             ON r."targetType" = 'volume' AND v."dockerVolumeName" = r."targetId"
           LEFT JOIN "service" s ON s."id" = v."serviceId"
           LEFT JOIN "database" d
             ON r."targetType" = 'database' AND d."id" = r."targetId"
           WHERE r."organizationId" = {organization_id}
           ORDER BY r."createdAt" DESC"#
    )
    .select_as::<RestoreRow>()
    .await?;

    let restores = rows
        .into_iter()
        .map(|row| RestoreSummary {
            target_name: target_name(&row.target_type, row.service_name.as_deref(), row.engine.as_deref()),
            id: row.id,
            backup_id: row.backup_id,
            target_type: row.target_type,
            project_name: row.project_name,
            status: row.status,
            error_message: row.error_message,
            created_at: row.created_at,
            started_at: row.started_at,
            finished_at: row.finished_at,
        })
        .collect();

    Ok(RestoreList { restores })
}

/// The spec fixes the daily run at 02.00 UTC.
const DAILY_BACKUP_UTC_HOUR: i64 = 2;
const BACKUP_JOB: &str = "backup";

/// The internal row a queued Backup Job loads. It carries the columns the
/// worker needs and nothing the dashboard formats.
#[derive(laravel::db::FromRow)]
#[allow(dead_code)]
struct StoredBackup {
    id: String,
    #[db(rename = "organizationId")]
    organization_id: Option<String>,
    #[db(rename = "projectId")]
    project_id: Option<String>,
    #[db(rename = "targetType")]
    target_type: String,
    #[db(rename = "targetId")]
    target_id: Option<String>,
    status: String,
    #[db(rename = "storageKey")]
    storage_key: Option<String>,
    #[db(rename = "storageProvider")]
    storage_provider: Option<String>,
    #[db(rename = "sizeBytes")]
    size_bytes: i64,
    #[db(rename = "errorMessage")]
    error_message: Option<String>,
}

#[derive(laravel::db::FromRow)]
struct BackupTarget {
    #[db(rename = "targetType")]
    target_type: String,
    #[db(rename = "targetId")]
    target_id: Option<String>,
    #[db(rename = "organizationId")]
    organization_id: Option<String>,
    #[db(rename = "projectId")]
    project_id: Option<String>,
}

#[derive(laravel::db::FromRow)]
struct InsertedId {
    id: String,
}

/// Creates today's Backups if they do not exist yet and queues one Job per
/// Backup. Running twice on the same day is a no-op, which is what makes a
/// worker restart safe.
pub async fn schedule_daily_backups() -> laravel::Result<usize> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0);

    schedule_daily_backups_at(now).await
}

/// Deterministic entry point for tests: `now_secs` is seconds since the Unix
/// epoch. The advisory lock key uses the UTC day so two workers cannot both
/// schedule the same day's Backups.
pub async fn schedule_daily_backups_at(now_secs: i64) -> laravel::Result<usize> {
    let hour = (now_secs / 3_600).rem_euclid(24);
    if hour < DAILY_BACKUP_UTC_HOUR {
        return Ok(0);
    }

    let start_of_day = now_secs - now_secs.rem_euclid(86_400);

    db::transaction(async move |_| {
        let lock = format!("backup-schedule:{start_of_day}");
        db::query!(r#"SELECT pg_advisory_xact_lock(hashtext({lock}))"#)
            .statement()
            .await?;

        let mut targets = db::query!(
            r#"SELECT 'database' AS "targetType", d."id" AS "targetId",
                      p."organizationId", p."id" AS "projectId"
               FROM "database" d
               JOIN "project" p ON p."id" = d."projectId"
               WHERE NOT EXISTS (
                 SELECT 1 FROM "backup" b
                 WHERE b."targetType" = 'database' AND b."targetId" = d."id"
                   AND b."createdAt" >= to_timestamp({start_of_day})
               )
               UNION ALL
               SELECT 'volume', v."dockerVolumeName", p."organizationId", p."id"
               FROM "volume" v
               JOIN "service" s ON s."id" = v."serviceId"
               JOIN "project" p ON p."id" = s."projectId"
               WHERE NOT EXISTS (
                 SELECT 1 FROM "backup" b
                 WHERE b."targetType" = 'volume' AND b."targetId" = v."dockerVolumeName"
                   AND b."createdAt" >= to_timestamp({start_of_day})
               )"#
        )
        .select_as::<BackupTarget>()
        .await?;

        let platform_exists = db::query!(
            r#"SELECT 1 FROM "backup"
               WHERE "targetType" = 'platform' AND "createdAt" >= to_timestamp({start_of_day})
               LIMIT 1"#
        )
        .scalar::<i32>()
        .await?;

        if platform_exists.is_none() {
            targets.push(BackupTarget {
                target_type: "platform".to_owned(),
                target_id: None,
                organization_id: None,
                project_id: None,
            });
        }

        let days = RETENTION_DAYS as i32;
        let mut scheduled = 0;

        for target in targets {
            let organization_id = target.organization_id.clone();
            let project_id = target.project_id.clone();
            let target_type = target.target_type.clone();
            let target_id = target.target_id.clone();

            let inserted = db::query!(
                r#"INSERT INTO "backup" ("id", "organizationId", "projectId",
                     "targetType", "targetId", "expiresAt")
                   VALUES (gen_random_uuid()::text, {organization_id}, {project_id},
                     {target_type}, {target_id}, now() + make_interval(days => {days}))
                   RETURNING "id""#
            )
            .insert_returning_as::<InsertedId>()
            .await?
            .ok_or_else(|| laravel::Error::msg("The Backup was not saved."))?;

            crate::platform::jobs::enqueue(BACKUP_JOB, &serde_json::json!({ "backupId": inserted.id })).await?;

            scheduled += 1;
        }

        Ok(scheduled)
    })
    .await
}

fn backup_storage_key(backup: &StoredBackup) -> String {
    let extension = if backup.target_type == "volume" {
        ".tar.gz"
    } else {
        ".backup"
    };
    let owner = backup.organization_id.as_deref().unwrap_or("platform");

    format!("backups/{owner}/{}{extension}", backup.id)
}

/// The platform PostgreSQL connection the Control Plane backs up. Read from
/// `DATABASE_URL` so a renamed container does not silently break the copy.
fn platform_target() -> laravel::Result<(String, String, String)> {
    let connection = std::env::var("DATABASE_URL")
        .map_err(|_| laravel::Error::msg("DATABASE_URL is required to back up the platform PostgreSQL."))?;
    let parsed = url::Url::parse(&connection).map_err(|_| laravel::Error::msg("DATABASE_URL is invalid."))?;

    let container = std::env::var("PLATFORM_DB_CONTAINER").unwrap_or_else(|_| "stealth-postgres".to_owned());
    let database = percent_decode(parsed.path().trim_start_matches('/'));
    let username = percent_decode(parsed.username());

    Ok((container, database, username))
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%'
            && index + 2 < bytes.len()
            && let (Some(high), Some(low)) = (hex_digit(bytes[index + 1]), hex_digit(bytes[index + 2]))
        {
            out.push(high * 16 + low);
            index += 3;
            continue;
        }
        out.push(bytes[index]);
        index += 1;
    }

    String::from_utf8_lossy(&out).into_owned()
}

fn hex_digit(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

async fn load_backup(backup_id: &str) -> laravel::Result<Option<StoredBackup>> {
    db::query!(
        r#"SELECT "id", "organizationId", "projectId", "targetType", "targetId",
                  "status", "storageKey", "storageProvider", "sizeBytes", "errorMessage"
           FROM "backup" WHERE "id" = {backup_id}"#
    )
    .select_one_as::<StoredBackup>()
    .await
}

async fn mark_failed(backup_id: &str, message: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "backup" SET "status" = 'failed', "errorMessage" = {message}
           WHERE "id" = {backup_id}"#
    )
    .update()
    .await?;

    Ok(())
}

/// Closes out a Backup whose worker Job failed or was orphaned mid-run.
pub async fn fail_stale(job: &crate::platform::jobs::Job, message: &str) -> laravel::Result<()> {
    if let Some(backup_id) = job.payload["backupId"].as_str() {
        mark_failed(backup_id, message).await?;
    }

    Ok(())
}

/// Runs one queued Backup Job end to end and records the outcome on the Backup
/// row. A failed Backup is visible in the dashboard and audited, because losing
/// the recovery window silently is the dangerous case.
pub async fn run_backup_job(job: &crate::platform::jobs::Job) -> laravel::Result<(String, String)> {
    let backup_id = job.payload["backupId"]
        .as_str()
        .ok_or_else(|| laravel::Error::msg("The Backup Job has no backupId."))?
        .to_owned();

    let Some(backup) = load_backup(&backup_id).await? else {
        // The Project may have been deleted after the Job was queued.
        return Ok(("completed".into(), String::new()));
    };
    if backup.status == "completed" {
        return Ok(("completed".into(), String::new()));
    }

    db::query!(r#"UPDATE "backup" SET "status" = 'running', "errorMessage" = NULL WHERE "id" = {backup_id}"#)
        .update()
        .await?;

    let node = match crate::platform::nodes::healthy().await? {
        Some(node) => node,
        None => {
            let message = "The Node Agent cannot be reached, so the Backup was not run.";
            mark_failed(&backup_id, message).await?;
            record_failure(&backup, message).await;
            return Ok(("failed".into(), message.into()));
        }
    };

    let request = match backup.target_type.as_str() {
        "platform" => {
            let (container_name, database_name, username) = platform_target()?;
            crate::platform::node_agent::BackupRequest {
                backup_id: backup_id.clone(),
                target_type: "platform".to_owned(),
                target_id: None,
                container_name: Some(container_name),
                database_name: Some(database_name),
                username: Some(username),
            }
        }
        target_type => crate::platform::node_agent::BackupRequest {
            backup_id: backup_id.clone(),
            target_type: target_type.to_owned(),
            target_id: backup.target_id.clone(),
            container_name: None,
            database_name: None,
            username: None,
        },
    };

    let produced = match crate::platform::node_agent::create_backup(&node, &request).await {
        crate::platform::node_agent::Reply::Accepted(artifact) => artifact,
        crate::platform::node_agent::Reply::Refused(status) => {
            let message = format!("Node Agent menolak Backup ({status}).");
            let _ = crate::platform::node_agent::discard_backup(&node, &backup_id).await;
            mark_failed(&backup_id, &message).await?;
            record_failure(&backup, &message).await;
            return Ok(("failed".into(), message));
        }
        crate::platform::node_agent::Reply::Unreachable => {
            let message = "The Node Agent cannot be reached, so the Backup was not run.";
            mark_failed(&backup_id, message).await?;
            record_failure(&backup, message).await;
            return Ok(("failed".into(), message.into()));
        }
    };

    // Always remove the staged artifact, even when storing the durable copy
    // fails; otherwise failed runs leak dump files on the node forever.
    let staging = crate::platform::backup_storage::staging_path("backup", &backup_id);
    let result = async {
        let (size, sha256_hex) =
            match crate::platform::node_agent::download_backup_to_file(&node, &backup_id, &staging).await {
                crate::platform::node_agent::DownloadFileOutcome::Saved { size_bytes, sha256_hex } => {
                    (size_bytes, sha256_hex)
                }
                crate::platform::node_agent::DownloadFileOutcome::Refused(status) => {
                    return Err(laravel::Error::msg(format!(
                        "The Node Agent did not hand over the Backup ({status})."
                    )));
                }
                crate::platform::node_agent::DownloadFileOutcome::Unreachable => {
                    return Err(laravel::Error::msg(
                        "The Node Agent cannot be reached while downloading the Backup.",
                    ));
                }
                crate::platform::node_agent::DownloadFileOutcome::Io(message) => {
                    return Err(laravel::Error::msg(format!(
                        "Failed to write the temporary Backup file: {message}"
                    )));
                }
            };

        let storage_key = backup_storage_key(&backup);
        crate::platform::backup_storage::put_file(&storage_key, &staging, &sha256_hex).await?;
        let provider = crate::platform::backup_storage::Config::from_env()
            .provider()
            .as_str()
            .to_owned();

        db::query!(
            r#"UPDATE "backup"
               SET "status" = 'completed', "storageKey" = {storage_key},
                   "storageProvider" = {provider}, "sizeBytes" = {size},
                   "errorMessage" = NULL
               WHERE "id" = {backup_id}"#
        )
        .update()
        .await?;

        Ok::<(), laravel::Error>(())
    }
    .await;

    let _ = tokio::fs::remove_file(&staging).await;
    let _ = crate::platform::node_agent::discard_backup(&node, &backup_id).await;

    match result {
        Ok(()) => {
            let _ = produced;
            Ok(("completed".into(), String::new()))
        }
        Err(error) => {
            let message = error.to_string();
            mark_failed(&backup_id, &message).await?;
            record_failure(&backup, &message).await;
            Ok(("failed".into(), message))
        }
    }
}

/// A failed Backup is audited only for tenant-owned targets; the platform copy
/// has no Organization and shows up in the dashboard list instead.
async fn record_failure(backup: &StoredBackup, message: &str) {
    if let Some(organization_id) = backup.organization_id.as_deref() {
        let _ = crate::platform::audit::record(
            "backup.failed",
            organization_id,
            None,
            None,
            serde_json::json!({
                "backupId": backup.id,
                "targetType": backup.target_type,
                "targetId": backup.target_id,
                "error": message,
            }),
        )
        .await;
    }
}

#[derive(Clone, Debug)]
pub struct BackupDownloadMeta {
    pub id: String,
    pub target_type: String,
    pub storage_key: String,
    pub provider: crate::platform::backup_storage::Provider,
}

/// Returns download metadata for one completed, tenant-owned Backup in `organization_id`.
pub async fn get_download_meta(organization_id: &str, backup_id: &str) -> laravel::Result<BackupDownloadMeta> {
    #[derive(laravel::db::FromRow)]
    struct Row {
        id: String,
        #[db(rename = "targetType")]
        target_type: String,
        status: String,
        #[db(rename = "storageKey")]
        storage_key: Option<String>,
        #[db(rename = "storageProvider")]
        storage_provider: Option<String>,
    }

    let row = db::query!(
        r#"SELECT "id", "targetType", "status", "storageKey", "storageProvider"
           FROM "backup"
           WHERE "id" = {backup_id} AND "organizationId" = {organization_id}"#
    )
    .select_one_as::<Row>()
    .await?
    .ok_or_else(|| laravel::abort_with(laravel::http::StatusCode::NOT_FOUND, "Backup not found."))?;

    if row.status != "completed" {
        return Err(laravel::abort_with(
            laravel::http::StatusCode::CONFLICT,
            "The Backup has not finished, so it cannot be downloaded yet.",
        ));
    }

    let Some(storage_key) = row.storage_key else {
        return Err(laravel::abort_with(
            laravel::http::StatusCode::NOT_FOUND,
            "The Backup artifact is unavailable.",
        ));
    };

    let provider = match row.storage_provider.as_deref() {
        Some("s3") => crate::platform::backup_storage::Provider::S3,
        _ => crate::platform::backup_storage::Provider::Local,
    };

    Ok(BackupDownloadMeta {
        id: row.id,
        target_type: row.target_type,
        storage_key,
        provider,
    })
}

/// Deletes Backups whose seven days are up, object first so a failed removal can
/// be retried on the next pass. Returns how many metadata rows were removed.
pub async fn prune_backups() -> laravel::Result<usize> {
    #[derive(laravel::db::FromRow)]
    struct Expired {
        id: String,
        #[db(rename = "storageKey")]
        storage_key: Option<String>,
        #[db(rename = "storageProvider")]
        storage_provider: Option<String>,
    }

    let expired = db::query!(
        r#"SELECT "id", "storageKey", "storageProvider" FROM "backup"
           WHERE "expiresAt" <= now()
           ORDER BY "expiresAt""#
    )
    .select_as::<Expired>()
    .await?;

    let mut removed = 0;

    for row in expired {
        if let (Some(storage_key), Some(storage_provider)) =
            (row.storage_key.as_deref(), row.storage_provider.as_deref())
        {
            let provider = match storage_provider {
                "s3" => crate::platform::backup_storage::Provider::S3,
                _ => crate::platform::backup_storage::Provider::Local,
            };
            if crate::platform::backup_storage::remove(storage_key, provider)
                .await
                .is_err()
            {
                // Leave the row so the next pass retries; an object that cannot
                // be removed is the operator's signal, not silent data loss.
                continue;
            }
        }

        let id = row.id;
        db::query!(r#"DELETE FROM "backup" WHERE "id" = {id}"#)
            .statement()
            .await?;
        removed += 1;
    }

    Ok(removed)
}
