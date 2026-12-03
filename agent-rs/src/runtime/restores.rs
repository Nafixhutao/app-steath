//! Restores. The artifact is streamed to disk first, so a large Backup never has
//! to fit in memory, then applied to its original Database or Volume.
//!
//! Port of `agent/internal/runtime/restores.go`.

use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use tokio::fs;
use tokio::io::{AsyncRead, AsyncWriteExt};

use super::databases::{database_role, schema_name_for, shared_server_for};
use super::{Manager, RestoreRequest, RuntimeError, RuntimeResult};
use crate::api::contract::RestoreResult;

const RESTORE_TARGET_DATABASE: &str = "database";
const RESTORE_TARGET_VOLUME: &str = "volume";

static RESTORE_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9-]{1,64}$").expect("restore id regex"));

impl Manager {
    /// Stages the artifact body, applies it to the original target, and removes
    /// the staged file.
    pub(crate) async fn restore_artifact(
        &self,
        request: RestoreRequest,
        body: Box<dyn AsyncRead + Send + Unpin>,
    ) -> RuntimeResult<RestoreResult> {
        if !RESTORE_ID.is_match(&request.restore_id) {
            return Err(RuntimeError::InvalidRestore(
                "invalid restore request: restoreId is not valid".to_owned(),
            ));
        }
        let Some(dir) = self.restore_dir.clone() else {
            return Err(RuntimeError::InvalidRestore(
                "invalid restore request: the agent has no Restore directory".to_owned(),
            ));
        };

        fs::create_dir_all(&dir).await.map_err(|error| {
            RuntimeError::Other(format!("prepare the Restore directory: {error}"))
        })?;

        let path = dir.join(format!("restore-{}.artifact", uuid::Uuid::new_v4()));
        let result = self.restore_staged(&request, &path, body).await;
        let _ = fs::remove_file(&path).await;

        result
    }

    async fn restore_staged(
        &self,
        request: &RestoreRequest,
        path: &Path,
        mut body: Box<dyn AsyncRead + Send + Unpin>,
    ) -> RuntimeResult<RestoreResult> {
        let mut file = fs::File::create(path)
            .await
            .map_err(|error| RuntimeError::Other(format!("stage the Backup artifact: {error}")))?;

        let written = tokio::io::copy(&mut body, &mut file)
            .await
            .map_err(|error| RuntimeError::Other(format!("stage the Backup artifact: {error}")))?;
        file.flush()
            .await
            .map_err(|error| RuntimeError::Other(format!("stage the Backup artifact: {error}")))?;
        drop(file);

        if written == 0 {
            return Err(RuntimeError::InvalidRestore(
                "invalid restore request: the Backup artifact is empty".to_owned(),
            ));
        }

        match request.target_type.as_str() {
            RESTORE_TARGET_DATABASE => {
                // A Database is a schema inside the shared server.
                let engine = self.engine_for_database(&request.target_id).await;
                let server = shared_server_for(&engine);
                let info = self
                    .docker
                    .inspect_container(&server.name)
                    .await
                    .map_err(|_| RuntimeError::RestoreTargetNotFound)?;
                if !info.running() {
                    return Err(RuntimeError::InvalidRestore(format!(
                        "invalid restore request: Database {} is not running",
                        request.target_id
                    )));
                }

                let schema = schema_name_for(&request.target_id);
                let username = database_role(self, &engine, &request.target_id).await;

                self.docker
                    .restore_database(&server.name, &schema, &username, &engine, path)
                    .await
                    .map_err(|error| {
                        RuntimeError::Other(format!(
                            "restore Database {}: {error}",
                            request.target_id
                        ))
                    })?;
            }
            RESTORE_TARGET_VOLUME => {
                if request.target_id.is_empty() {
                    return Err(RuntimeError::InvalidRestore(
                        "invalid restore request: targetId is required for a Volume Restore"
                            .to_owned(),
                    ));
                }
                let (_, exists) =
                    self.docker
                        .volume_usage(&request.target_id)
                        .await
                        .map_err(|error| {
                            RuntimeError::Other(format!(
                                "inspect Volume {}: {error}",
                                request.target_id
                            ))
                        })?;
                if !exists {
                    return Err(RuntimeError::RestoreTargetNotFound);
                }

                self.docker
                    .restore_volume(&request.target_id, path)
                    .await
                    .map_err(|error| {
                        RuntimeError::Other(format!(
                            "restore Volume {}: {error}",
                            request.target_id
                        ))
                    })?;
            }
            other => {
                return Err(RuntimeError::InvalidRestore(format!(
                    "invalid restore request: unknown targetType {other:?}"
                )));
            }
        }

        Ok(RestoreResult {
            restore_id: request.restore_id.clone(),
            status: "completed".to_owned(),
        })
    }
}
