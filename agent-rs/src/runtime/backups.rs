//! Backup artifacts. The Control Plane asks for an artifact, downloads it, then
//! removes it; nothing is kept on the node longer than that.
//!
//! Port of `agent/internal/runtime/backups.go`.

use std::path::PathBuf;
use std::sync::LazyLock;

use regex::Regex;
use tokio::fs;

use super::databases::{database_role, shared_server_for};
use super::{
    BACKUP_TARGET_DATABASE, BACKUP_TARGET_PLATFORM, BACKUP_TARGET_VOLUME, BackupArtifact,
    BackupRequest, DATABASE_ENGINE_MYSQL, DATABASE_ENGINE_POSTGRES, Manager, RuntimeError,
    RuntimeResult, sanitize_id,
};

/// Keeps a Backup id usable as a file name without escaping the work directory.
static BACKUP_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9-]{1,64}$").expect("backup id regex"));

fn backup_extension(engine: &str) -> &'static str {
    if engine == DATABASE_ENGINE_MYSQL {
        ".sql"
    } else {
        ".backup"
    }
}

impl Manager {
    /// Produces the artifact for one target and returns its size. It is
    /// idempotent: asking for the same Backup id twice reuses the existing file.
    pub(crate) async fn backup_artifact(
        &self,
        request: BackupRequest,
    ) -> RuntimeResult<BackupArtifact> {
        if !BACKUP_ID.is_match(&request.backup_id) {
            return Err(RuntimeError::InvalidBackup(
                "invalid backup request: backupId is not valid".to_owned(),
            ));
        }
        let Some(dir) = self.backup_dir.clone() else {
            return Err(RuntimeError::InvalidBackup(
                "invalid backup request: the agent has no Backup directory".to_owned(),
            ));
        };

        if let Some(existing) = self.backup_artifact_path(&request.backup_id) {
            if let Ok(metadata) = fs::metadata(&existing).await {
                return Ok(BackupArtifact {
                    backup_id: request.backup_id,
                    size_bytes: metadata.len() as i64,
                });
            }
        }

        fs::create_dir_all(&dir).await.map_err(|error| {
            RuntimeError::Other(format!("prepare the Backup directory: {error}"))
        })?;

        let file_name = sanitize_id(&request.backup_id);
        let mut path = dir.join(file_name);

        match request.target_type.as_str() {
            BACKUP_TARGET_DATABASE => {
                // A Database is a schema inside the shared server, not a
                // container of its own.
                let engine = self.engine_for_database(&request.target_id).await;
                let server = shared_server_for(&engine);
                let info = self
                    .docker
                    .inspect_container(&server.name)
                    .await
                    .map_err(|_| RuntimeError::UnknownBackup)?;
                if !info.running() {
                    return Err(RuntimeError::InvalidBackup(format!(
                        "invalid backup request: Database {} is not running",
                        request.target_id
                    )));
                }

                let schema = super::databases::schema_name_for(&request.target_id);
                let username = database_role(self, &engine, &request.target_id).await;
                path.set_file_name(format!(
                    "{}{}",
                    path.file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or_default(),
                    backup_extension(&engine)
                ));

                self.docker
                    .dump_database(&server.name, &schema, &username, &engine, &path)
                    .await
                    .map_err(|error| {
                        RuntimeError::Other(format!(
                            "back up Database {}: {error}",
                            request.target_id
                        ))
                    })?;
            }
            BACKUP_TARGET_VOLUME => {
                if request.target_id.is_empty() {
                    return Err(RuntimeError::InvalidBackup(
                        "invalid backup request: targetId is required for a Volume Backup"
                            .to_owned(),
                    ));
                }
                path.set_file_name(format!(
                    "{}.tar.gz",
                    path.file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or_default()
                ));
                self.docker
                    .archive_volume(&request.target_id, &path)
                    .await
                    .map_err(|error| {
                        RuntimeError::Other(format!(
                            "archive Volume {}: {error}",
                            request.target_id
                        ))
                    })?;
            }
            BACKUP_TARGET_PLATFORM => {
                if request.container_name.is_empty()
                    || request.database_name.is_empty()
                    || request.username.is_empty()
                {
                    return Err(RuntimeError::InvalidBackup(
                        "invalid backup request: a platform Backup needs containerName, databaseName, and username"
                            .to_owned(),
                    ));
                }
                path.set_file_name(format!(
                    "{}.backup",
                    path.file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or_default()
                ));
                self.docker
                    .dump_database(
                        &request.container_name,
                        &request.database_name,
                        &request.username,
                        DATABASE_ENGINE_POSTGRES,
                        &path,
                    )
                    .await
                    .map_err(|error| {
                        RuntimeError::Other(format!("back up the platform PostgreSQL: {error}"))
                    })?;
            }
            other => {
                return Err(RuntimeError::InvalidBackup(format!(
                    "invalid backup request: unknown targetType {other:?}"
                )));
            }
        }

        let metadata = fs::metadata(&path)
            .await
            .map_err(|error| RuntimeError::Other(format!("read the Backup artifact: {error}")))?;
        if metadata.len() == 0 {
            let _ = fs::remove_file(&path).await;
            return Err(RuntimeError::Other(
                "the Backup artifact is empty".to_owned(),
            ));
        }

        self.remember_backup_artifact(&request.backup_id, path);

        Ok(BackupArtifact {
            backup_id: request.backup_id,
            size_bytes: metadata.len() as i64,
        })
    }

    /// Returns the path and size of an artifact so the API can stream it without
    /// loading the whole file into memory.
    pub(crate) fn backup_content_path(&self, backup_id: &str) -> RuntimeResult<(PathBuf, i64)> {
        let Some(path) = self.backup_artifact_path(backup_id) else {
            return Err(RuntimeError::UnknownBackup);
        };

        match std::fs::metadata(&path) {
            Ok(metadata) => Ok((path, metadata.len() as i64)),
            Err(_) => {
                self.forget_backup_artifact(backup_id);
                Err(RuntimeError::UnknownBackup)
            }
        }
    }

    /// Deletes the artifact after the Control Plane stored it.
    pub(crate) fn remove_backup_artifact(&self, backup_id: &str) -> RuntimeResult<bool> {
        let Some(path) = self.backup_artifact_path(backup_id) else {
            return Ok(false);
        };

        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(RuntimeError::Other(error.to_string())),
        }
        self.forget_backup_artifact(backup_id);

        Ok(true)
    }

    fn backup_artifact_path(&self, backup_id: &str) -> Option<PathBuf> {
        self.backup_artifacts
            .lock()
            .ok()
            .and_then(|artifacts| artifacts.get(backup_id).cloned())
    }

    fn remember_backup_artifact(&self, backup_id: &str, path: PathBuf) {
        if let Ok(mut artifacts) = self.backup_artifacts.lock() {
            artifacts.insert(backup_id.to_owned(), path);
        }
    }

    fn forget_backup_artifact(&self, backup_id: &str) {
        if let Ok(mut artifacts) = self.backup_artifacts.lock() {
            artifacts.remove(backup_id);
        }
    }
}
