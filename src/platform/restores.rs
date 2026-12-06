use laravel::db;
use laravel::errors::Status;

use crate::platform::{audit, backup_storage, backups, jobs, node_agent, nodes};

const RESTORE_JOB: &str = "restore";

#[derive(Debug, thiserror::Error, Status)]
#[error("Backup tidak ditemukan.")]
#[status(404)]
pub struct BackupNotFound;

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(400)]
pub struct BackupNotRestorable(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(409)]
pub struct RestoreConflict(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct ConfirmationMismatch(pub String);

#[derive(laravel::db::FromRow)]
#[allow(dead_code)]
struct RestorableBackup {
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
    #[db(rename = "projectName")]
    project_name: Option<String>,
    #[db(rename = "serviceName")]
    service_name: Option<String>,
    engine: Option<String>,
}

impl RestorableBackup {
    fn target_name(&self) -> String {
        backups::target_name(&self.target_type, self.service_name.as_deref(), self.engine.as_deref())
    }
}

#[derive(laravel::db::FromRow)]
struct RestoreRow {
    id: String,
    #[db(rename = "organizationId")]
    organization_id: String,
    #[db(rename = "projectId")]
    project_id: Option<String>,
    #[db(rename = "backupId")]
    backup_id: Option<String>,
    #[db(rename = "targetType")]
    target_type: String,
    #[db(rename = "targetId")]
    target_id: String,
    status: String,
    #[db(rename = "createdBy")]
    created_by: Option<String>,
}

#[derive(laravel::db::FromRow)]
struct AffectedService {
    id: String,
    name: String,
    status: String,
}

#[derive(laravel::db::FromRow)]
struct InsertedRestore {
    id: String,
}

async fn load_backup(organization_id: &str, backup_id: &str) -> laravel::Result<Option<RestorableBackup>> {
    db::query!(
        r#"SELECT b."id", b."organizationId", b."projectId", b."targetType",
                  b."targetId", b."status", b."storageKey", b."storageProvider",
                  p."name" AS "projectName", s."name" AS "serviceName", d."engine"
           FROM "backup" b
           LEFT JOIN "project" p ON p."id" = b."projectId"
           LEFT JOIN "volume" v
             ON b."targetType" = 'volume' AND v."dockerVolumeName" = b."targetId"
           LEFT JOIN "service" s ON s."id" = v."serviceId"
           LEFT JOIN "database" d
             ON b."targetType" = 'database' AND d."id" = b."targetId"
           WHERE b."id" = {backup_id} AND b."organizationId" = {organization_id}"#
    )
    .select_one_as::<RestorableBackup>()
    .await
}

/// Queues a Restore of one completed Database or Volume Backup. The typed
/// confirmation must match the target name the dashboard shows, so a click alone
/// can never start a Restore.
pub async fn create_restore(
    organization_id: &str,
    actor_user_id: &str,
    backup_id: &str,
    confirmation: &str,
) -> laravel::Result<String> {
    let backup = load_backup(organization_id, backup_id).await?.ok_or(BackupNotFound)?;

    if backup.target_type == "platform" {
        return Err(BackupNotRestorable("Hanya Backup Database dan Volume yang bisa dipulihkan.".into()).into());
    }
    if backup.status != "completed" {
        return Err(RestoreConflict("Hanya Backup yang sudah selesai yang bisa dipulihkan.".into()).into());
    }
    let target_id = backup.target_id.clone().filter(|value| !value.is_empty());
    if backup.storage_key.is_none() || backup.storage_provider.is_none() || target_id.is_none() {
        return Err(RestoreConflict("Artefak Backup yang tersimpan sudah tidak tersedia.".into()).into());
    }

    let expected = backup.target_name();
    if confirmation.trim() != expected {
        return Err(ConfirmationMismatch(format!("Ketik \"{expected}\" untuk mengonfirmasi pemulihan.")).into());
    }

    let organization_id = organization_id.to_owned();
    let actor_user_id = actor_user_id.to_owned();
    let backup_id = backup.id.clone();
    let project_id = backup.project_id.clone();
    let target_type = backup.target_type.clone();
    let target_id_value = target_id.unwrap_or_default();

    let audit_organization = organization_id.clone();
    let audit_actor = actor_user_id.clone();
    let audit_backup = backup_id.clone();
    let audit_target_type = target_type.clone();
    let audit_target_id = target_id_value.clone();

    let restore = db::transaction(async move |_| {
        let active = db::query!(
            r#"SELECT 1 FROM "restore"
               WHERE "organizationId" = {organization_id} AND "targetType" = {target_type}
                 AND "targetId" = {target_id_value}
                 AND "status" IN ('pending', 'running')
               LIMIT 1"#
        )
        .scalar::<i32>()
        .await?;
        if active.is_some() {
            return Err(RestoreConflict("Pemulihan untuk target ini sedang berjalan.".into()).into());
        }

        let restore = db::query!(
            r#"INSERT INTO "restore" ("id", "organizationId", "projectId", "backupId",
                 "targetType", "targetId", "createdBy")
               VALUES (gen_random_uuid()::text, {organization_id}, {project_id}, {backup_id},
                 {target_type}, {target_id_value}, {actor_user_id})
               RETURNING "id""#
        )
        .insert_returning_as::<InsertedRestore>()
        .await?
        .ok_or_else(|| laravel::Error::msg("Restore tidak tersimpan."))?;

        let payload = serde_json::json!({ "restoreId": restore.id });
        jobs::enqueue(RESTORE_JOB, &payload).await?;

        Ok(restore.id)
    })
    .await?;

    audit::record(
        "backup.restore_requested",
        &audit_organization,
        Some(&audit_actor),
        None,
        serde_json::json!({
            "restoreId": restore,
            "backupId": audit_backup,
            "targetType": audit_target_type,
            "targetId": audit_target_id,
            "targetName": expected,
        }),
    )
    .await?;

    Ok(restore)
}

async fn load_restore(restore_id: &str) -> laravel::Result<Option<RestoreRow>> {
    db::query!(
        r#"SELECT "id", "organizationId", "projectId", "backupId", "targetType",
                  "targetId", "status", "createdBy"
           FROM "restore" WHERE "id" = {restore_id}"#
    )
    .select_one_as::<RestoreRow>()
    .await
}

/// The Services that must be stopped for a Restore: every Service in the Project
/// for a Database, and the owning Service for a Volume.
async fn affected_services(row: &RestoreRow) -> laravel::Result<Vec<AffectedService>> {
    if row.target_type == "database" {
        let project_id = row.project_id.clone();
        return db::query!(
            r#"SELECT "id", "name", "status" FROM "service"
               WHERE "projectId" = {project_id} ORDER BY "createdAt""#
        )
        .select_as::<AffectedService>()
        .await;
    }

    let target_id = row.target_id.clone();
    db::query!(
        r#"SELECT s."id", s."name", s."status"
           FROM "volume" v JOIN "service" s ON s."id" = v."serviceId"
           WHERE v."dockerVolumeName" = {target_id}"#
    )
    .select_as::<AffectedService>()
    .await
}

async fn set_service_status(service_id: &str, status: &str) -> laravel::Result<()> {
    db::query!(r#"UPDATE "service" SET "status" = {status} WHERE "id" = {service_id}"#)
        .update()
        .await?;

    Ok(())
}

async fn stop_for_restore(node: &crate::models::Node, organization_id: &str, id: &str) -> laravel::Result<()> {
    match node_agent::stop_service(node, id).await {
        node_agent::Reply::Accepted(_) => set_service_status(id, "stopped").await,
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            let _ = organization_id;
            Err(laravel::Error::msg("Service tidak bisa dihentikan untuk Restore."))
        }
    }
}

async fn start_after_restore(node: &crate::models::Node, id: &str) -> Option<String> {
    match node_agent::start_service(node, id).await {
        node_agent::Reply::Accepted(_) => {
            if let Err(error) = set_service_status(id, "running").await {
                return Some(error.to_string());
            }
            None
        }
        node_agent::Reply::Refused(status) => Some(format!("Node Agent menolak start ({status}).")),
        node_agent::Reply::Unreachable => Some("Node Agent tidak bisa dihubungi.".to_owned()),
    }
}

/// Runs one queued Restore Job end to end. The Services that were running are
/// always started again, whether the data work succeeded or failed, so a failed
/// Restore does not leave the Project down.
pub async fn run_restore_job(job: &jobs::Job) -> laravel::Result<(String, String)> {
    let restore_id = job.payload["restoreId"]
        .as_str()
        .ok_or_else(|| laravel::Error::msg("Restore Job tidak punya restoreId."))?
        .to_owned();

    let Some(row) = load_restore(&restore_id).await? else {
        return Ok(("completed".into(), String::new()));
    };
    if row.status == "completed" {
        return Ok(("completed".into(), String::new()));
    }

    let artifact = match row.backup_id.as_deref() {
        Some(backup_id) => {
            #[derive(laravel::db::FromRow)]
            struct Artifact {
                #[db(rename = "storageKey")]
                storage_key: Option<String>,
                #[db(rename = "storageProvider")]
                storage_provider: Option<String>,
            }

            db::query!(r#"SELECT "storageKey", "storageProvider" FROM "backup" WHERE "id" = {backup_id}"#)
                .select_one_as::<Artifact>()
                .await?
        }
        None => None,
    };

    db::query!(
        r#"UPDATE "restore"
           SET "status" = 'running', "errorMessage" = NULL,
               "startedAt" = COALESCE("startedAt", now())
           WHERE "id" = {restore_id}"#
    )
    .update()
    .await?;

    let services = affected_services(&row).await?;
    let was_running: Vec<&AffectedService> = services.iter().filter(|service| service.status == "running").collect();

    let node = match nodes::healthy().await? {
        Some(node) => node,
        None => {
            let message = "Node Agent tidak bisa dihubungi, jadi Restore tidak dijalankan.";
            mark_failed(&restore_id, message).await?;
            audit_failure(&row, message).await;
            return Ok(("failed".into(), message.into()));
        }
    };

    let mut failure: Option<String> = None;

    let data_work = async {
        let key = artifact
            .as_ref()
            .and_then(|artifact| artifact.storage_key.clone())
            .ok_or_else(|| laravel::Error::msg("Artefak Backup sudah tidak tersedia."))?;
        let provider = artifact
            .as_ref()
            .and_then(|artifact| artifact.storage_provider.as_deref())
            .ok_or_else(|| laravel::Error::msg("Artefak Backup sudah tidak tersedia."))?;
        let provider = match provider {
            "s3" => backup_storage::Provider::S3,
            _ => backup_storage::Provider::Local,
        };

        for service in &was_running {
            stop_for_restore(&node, &row.organization_id, &service.id).await?;
        }

        let staging = match provider {
            backup_storage::Provider::Local => None,
            backup_storage::Provider::S3 => {
                let path = backup_storage::staging_path("restore", &restore_id);
                backup_storage::download_to_file(&key, provider, &path).await?;
                Some(path)
            }
        };

        let source_path = match &staging {
            Some(path) => path.clone(),
            None => backup_storage::local_file_path(&key)?,
        };

        let reply =
            node_agent::send_restore_file(&node, &restore_id, &row.target_type, &row.target_id, &source_path).await;
        if let Some(path) = staging {
            let _ = tokio::fs::remove_file(path).await;
        }

        match reply {
            node_agent::Reply::Accepted(_) => Ok(()),
            node_agent::Reply::Refused(status) => Err(laravel::Error::msg(format!(
                "Node Agent tidak bisa memulihkan Backup ({status})."
            ))),
            node_agent::Reply::Unreachable => Err(laravel::Error::msg(
                "Node Agent tidak bisa dihubungi saat memulihkan Backup.",
            )),
        }
    }
    .await;

    if let Err(error) = data_work {
        failure = Some(error.to_string());
    }

    let mut restart_errors = Vec::new();
    for service in &was_running {
        if let Some(error) = start_after_restore(&node, &service.id).await {
            restart_errors.push(format!("{}: {error}", service.name));
        }
    }

    match failure {
        Some(message) => {
            mark_failed(&restore_id, &message).await?;
            audit_failure(&row, &message).await;
            Ok(("failed".into(), message))
        }
        None => {
            db::query!(
                r#"UPDATE "restore"
                   SET "status" = 'completed', "errorMessage" = NULL, "finishedAt" = now()
                   WHERE "id" = {restore_id}"#
            )
            .update()
            .await?;

            let _ = audit::record(
                "backup.restored",
                &row.organization_id,
                row.created_by.as_deref(),
                None,
                serde_json::json!({
                    "restoreId": restore_id,
                    "backupId": row.backup_id,
                    "targetType": row.target_type,
                    "targetId": row.target_id,
                    "servicesRestarted": was_running.len() - restart_errors.len(),
                    "restartErrors": restart_errors,
                }),
            )
            .await;

            Ok(("completed".into(), String::new()))
        }
    }
}

async fn mark_failed(restore_id: &str, message: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "restore"
           SET "status" = 'failed', "errorMessage" = {message}, "finishedAt" = now()
           WHERE "id" = {restore_id}"#
    )
    .update()
    .await?;

    Ok(())
}

async fn audit_failure(row: &RestoreRow, message: &str) {
    let _ = audit::record(
        "backup.restore_failed",
        &row.organization_id,
        row.created_by.as_deref(),
        None,
        serde_json::json!({
            "restoreId": row.id,
            "backupId": row.backup_id,
            "targetType": row.target_type,
            "targetId": row.target_id,
            "error": message,
        }),
    )
    .await;
}

/// Fails Restores a previous worker left pending or running. There is exactly
/// one worker, so anything in flight when it starts is orphaned; leaving it
/// would block every later Restore of that target through the active index.
pub async fn recover_stale_restores() -> laravel::Result<usize> {
    let pending = db::query!(r#"SELECT count(*) AS "count" FROM "restore" WHERE "status" IN ('pending', 'running')"#)
        .scalar::<i64>()
        .await?
        .unwrap_or(0) as usize;

    if pending == 0 {
        return Ok(0);
    }

    db::query!(
        r#"UPDATE "restore"
           SET "status" = 'failed',
               "errorMessage" = 'Worker berhenti sebelum Restore selesai.',
               "finishedAt" = now()
           WHERE "status" IN ('pending', 'running')"#
    )
    .update()
    .await?;

    Ok(pending)
}

/// Closes out a Restore whose worker Job failed or exhausted retries.
pub async fn fail_stale(job: &jobs::Job, message: &str) -> laravel::Result<()> {
    if let Some(restore_id) = job.payload["restoreId"].as_str() {
        mark_failed(restore_id, message).await?;
    }

    Ok(())
}
