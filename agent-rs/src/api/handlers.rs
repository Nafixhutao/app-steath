//! Route handlers. They translate the contract into runtime calls and map
//! runtime errors onto the status codes the Control Plane already understands.

use std::io;
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::{Path, Query, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use futures_util::{TryStreamExt, stream};
use tokio_util::io::{ReaderStream, StreamReader};

use super::{
    AppState, contract, error_response, json_response, ndjson_body, ndjson_line, parse_json,
    runtime,
};
use crate::build::{self, BuildError};
use crate::runtime::{self as engine, RuntimeError};
use crate::scanner;
use crate::util::now_rfc3339;

pub async fn health() -> Response {
    json_response(
        StatusCode::OK,
        &contract::Health {
            status: "ok".to_owned(),
        },
    )
}

pub async fn node(State(state): State<AppState>) -> Response {
    json_response(StatusCode::OK, &state.node.info().await)
}

pub async fn host_metrics(State(state): State<AppState>) -> Response {
    let Some(collector) = state.host_metrics.as_ref() else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "host_metrics_unavailable",
            "The host metrics collector is not running on this node.",
        );
    };

    json_response(StatusCode::OK, &collector.snapshot())
}

pub async fn usage(State(state): State<AppState>) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.usage().await {
        Ok(report) => json_response(StatusCode::OK, &to_usage_report(&report)),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "usage_read_failed",
            error.to_string(),
        ),
    }
}

// ---------------------------------------------------------------------------
// Builds and scans
// ---------------------------------------------------------------------------

pub async fn start_build(State(state): State<AppState>, body: Bytes) -> Response {
    let request: contract::BuildRequest =
        match parse_json(&body, "The Build request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };

    let started = state.builds.start(build::Request {
        build_id: request.build_id,
        repo_url: request.repo_url,
        branch: request.branch,
        dockerfile_path: request.dockerfile_path,
        image_tag: request.image_tag,
        container_port: request.container_port.unwrap_or(0),
        commit_sha: request.commit_sha.unwrap_or_default(),
    });

    match started {
        Ok(snapshot) => json_response(StatusCode::ACCEPTED, &to_build(&snapshot)),
        Err(BuildError::Invalid(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_build_request", message)
        }
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "build_start_failed",
            error.to_string(),
        ),
    }
}

pub async fn get_build(State(state): State<AppState>, Path(build_id): Path<String>) -> Response {
    match state.builds.get(&build_id) {
        Ok(snapshot) => json_response(StatusCode::OK, &to_build(&snapshot)),
        Err(BuildError::UnknownBuild) => build_not_found(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "build_read_failed",
            error.to_string(),
        ),
    }
}

pub async fn cancel_build(State(state): State<AppState>, Path(build_id): Path<String>) -> Response {
    match state.builds.cancel(&build_id).await {
        Ok(snapshot) => json_response(StatusCode::OK, &to_build(&snapshot)),
        Err(BuildError::UnknownBuild) => build_not_found(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "build_cancel_failed",
            error.to_string(),
        ),
    }
}

pub async fn build_logs(
    State(state): State<AppState>,
    Path(build_id): Path<String>,
    Query(query): Query<contract::StreamBuildLogsQuery>,
) -> Response {
    // Reject an unknown Build before any bytes are written so the caller still
    // receives a JSON error with a real status code.
    if matches!(state.builds.get(&build_id), Err(BuildError::UnknownBuild)) {
        return build_not_found();
    }

    struct Logs {
        manager: Arc<build::Manager>,
        build_id: String,
        cursor: i64,
        done: bool,
    }

    let initial = Logs {
        manager: state.builds.clone(),
        build_id,
        cursor: query.after.unwrap_or(0),
        done: false,
    };

    let events = stream::unfold(initial, |mut logs| async move {
        loop {
            if logs.done {
                return None;
            }

            match logs.manager.events_since(&logs.build_id, logs.cursor) {
                Ok((events, finished)) => {
                    if !events.is_empty() {
                        let mut payload = Vec::new();
                        for event in events {
                            logs.cursor = event.sequence;
                            payload.extend_from_slice(&ndjson_line(&contract::BuildLogEvent {
                                sequence: event.sequence,
                                message: event.message,
                                timestamp: Some(event.timestamp),
                            }));
                        }
                        return Some((Ok::<_, io::Error>(Bytes::from(payload)), logs));
                    }
                    if finished {
                        return None;
                    }
                }
                Err(_) => return None,
            }

            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    });

    stream_response("application/x-ndjson", ndjson_body(events))
}

pub async fn scan(State(state): State<AppState>, body: Bytes) -> Response {
    let Some(scanner) = state.scanner.as_ref() else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "scanner_unavailable",
            "The image scanner is not configured.",
        );
    };

    let request: contract::ScanRequest =
        match parse_json(&body, "The Scan request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };
    if request.deployment_id.trim().is_empty() || request.image_ref.trim().is_empty() {
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid_scan_request",
            "deploymentId and imageRef are required.",
        );
    }

    let findings = scanner.scan(&request.image_ref).await;
    let report = contract::ScanReport {
        deployment_id: request.deployment_id,
        findings: findings
            .into_iter()
            .map(|finding| contract::ScanFinding {
                details: Some(finding.details),
                scanner: scanner_name(&finding.scanner),
                severity: scanner::normalize_severity(&finding.severity),
                title: finding.title,
            })
            .collect(),
    };

    json_response(StatusCode::OK, &report)
}

fn scanner_name(value: &str) -> String {
    match value {
        scanner::SCANNER_TRIVY => scanner::SCANNER_TRIVY.to_owned(),
        scanner::SCANNER_CLAMAV => scanner::SCANNER_CLAMAV.to_owned(),
        other => other.to_owned(),
    }
}

// ---------------------------------------------------------------------------
// Deployments
// ---------------------------------------------------------------------------

pub async fn deploy(State(state): State<AppState>, body: Bytes) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::DeployRequest =
        match parse_json(&body, "The Deploy request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };

    let mut environment = std::collections::HashMap::new();
    for variable in request.environment_variables.unwrap_or_default() {
        environment.insert(variable.name, variable.value);
    }

    let cpu_limit = if request.cpu_limit <= 0.0 {
        0.5
    } else {
        f64::from(request.cpu_limit)
    };

    let volume = request.volume.map(|volume| engine::VolumeMount {
        name: volume.name,
        mount_path: volume.mount_path,
        size_mb: volume.size_mb,
    });

    let result = runtime
        .deploy(engine::DeployRequest {
            deployment_id: request.deployment_id,
            service_id: request.service_id,
            project_id: request.project_id,
            organization_id: request.organization_id,
            hostname: request.hostname,
            image_ref: request.image_ref,
            container_port: request.container_port,
            health_path: request.health_path.unwrap_or_default(),
            cpu_limit,
            memory_limit_mb: request.memory_limit_mb,
            environment,
            volume,
        })
        .await;

    match result {
        Ok(result) => json_response(StatusCode::OK, &to_deployment(&result)),
        Err(RuntimeError::InvalidDeploy(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_deploy_request", message)
        }
        Err(RuntimeError::ServiceSuspended) => error_response(
            StatusCode::CONFLICT,
            "service_suspended",
            "The Service is suspended by the platform administrator.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "deploy_failed",
            error.to_string(),
        ),
    }
}

// ---------------------------------------------------------------------------
// Backups and restores
// ---------------------------------------------------------------------------

pub async fn create_backup(State(state): State<AppState>, body: Bytes) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::BackupRequest =
        match parse_json(&body, "The Backup request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };

    let result = runtime
        .backup(engine::BackupRequest {
            backup_id: request.backup_id,
            target_type: request.target_type,
            target_id: request.target_id.unwrap_or_default(),
            container_name: request.container_name.unwrap_or_default(),
            database_name: request.database_name.unwrap_or_default(),
            username: request.username.unwrap_or_default(),
        })
        .await;

    match result {
        Ok(artifact) => json_response(
            StatusCode::OK,
            &contract::BackupArtifact {
                backup_id: artifact.backup_id,
                size_bytes: artifact.size_bytes,
            },
        ),
        Err(RuntimeError::InvalidBackup(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_backup_request", message)
        }
        Err(RuntimeError::UnknownBackup) => error_response(
            StatusCode::NOT_FOUND,
            "backup_target_not_found",
            "Unknown backup target.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "backup_failed",
            error.to_string(),
        ),
    }
}

pub async fn backup_content(
    State(state): State<AppState>,
    Path(backup_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let (path, size) = match runtime.backup_content(&backup_id) {
        Ok(found) => found,
        Err(RuntimeError::UnknownBackup) => {
            return error_response(
                StatusCode::NOT_FOUND,
                "backup_not_found",
                "Backup artifact not found.",
            );
        }
        Err(error) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "backup_read_failed",
                error.to_string(),
            );
        }
    };

    let file = match tokio::fs::File::open(&path).await {
        Ok(file) => file,
        Err(_) => {
            return error_response(
                StatusCode::NOT_FOUND,
                "backup_not_found",
                "Backup artifact not found.",
            );
        }
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_LENGTH, size.to_string())
        .body(Body::from_stream(ReaderStream::new(file)))
        .unwrap_or_else(|_| {
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "backup_read_failed",
                "Could not stream the Backup artifact.",
            )
        })
}

pub async fn remove_backup(
    State(state): State<AppState>,
    Path(backup_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.remove_backup(&backup_id) {
        Ok(removed) => json_response(
            StatusCode::OK,
            &contract::BackupRemoval { backup_id, removed },
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "backup_remove_failed",
            error.to_string(),
        ),
    }
}

pub async fn restore_backup(
    State(state): State<AppState>,
    Path(restore_id): Path<String>,
    Query(query): Query<contract::RestoreBackupQuery>,
    body: Body,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let stream = body.into_data_stream();
    let reader = StreamReader::new(stream.map_err(io::Error::other));
    let result = runtime
        .restore(
            engine::RestoreRequest {
                restore_id: restore_id.clone(),
                target_type: query.target_type,
                target_id: query.target_id,
            },
            Box::new(reader),
        )
        .await;

    match result {
        Ok(result) => json_response(StatusCode::OK, &result),
        Err(RuntimeError::InvalidRestore(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_restore_request", message)
        }
        Err(RuntimeError::RestoreTargetNotFound) => error_response(
            StatusCode::NOT_FOUND,
            "restore_target_not_found",
            "Restore target not found.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "restore_failed",
            error.to_string(),
        ),
    }
}

// ---------------------------------------------------------------------------
// Deployments
// ---------------------------------------------------------------------------

pub async fn cancel_deployment(
    State(state): State<AppState>,
    Path(deployment_id): Path<String>,
    body: Bytes,
) -> Response {
    let request: contract::CancelDeploymentRequest =
        match parse_json(&body, "The cancel request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };
    if request.service_id.trim().is_empty() {
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid_cancel_request",
            "serviceId is required.",
        );
    }

    let mut build_cancelled = false;
    match state.builds.cancel(&deployment_id).await {
        Ok(snapshot) => build_cancelled = snapshot.status == "cancelled",
        Err(BuildError::UnknownBuild) => {}
        Err(error) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "build_cancel_failed",
                error.to_string(),
            );
        }
    }

    let mut abort = engine::AbortResult {
        deployment_id: deployment_id.clone(),
        service_id: request.service_id.clone(),
        ..engine::AbortResult::default()
    };
    if let Some(runtime) = state.runtime.as_ref() {
        let result = runtime
            .abort(engine::AbortRequest {
                deployment_id: deployment_id.clone(),
                service_id: request.service_id.clone(),
                image_ref: request.image_ref.unwrap_or_default(),
            })
            .await;
        match result {
            Ok(result) => abort = result,
            Err(RuntimeError::InvalidDeploy(message)) => {
                return error_response(StatusCode::BAD_REQUEST, "invalid_cancel_request", message);
            }
            Err(RuntimeError::Unavailable) => return runtime_unavailable(),
            Err(error) => {
                return error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "deployment_cancel_failed",
                    error.to_string(),
                );
            }
        }
    }

    json_response(
        StatusCode::OK,
        &contract::DeploymentAbort {
            deployment_id: abort.deployment_id,
            service_id: abort.service_id,
            build_cancelled,
            containers_removed: abort.containers_removed,
            image_removed: abort.image_removed,
        },
    )
}

// ---------------------------------------------------------------------------
// Volumes
// ---------------------------------------------------------------------------

pub async fn ensure_volume(
    State(state): State<AppState>,
    Path(name): Path<String>,
    body: Bytes,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::VolumeRequest =
        match parse_json(&body, "The Volume request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };

    let result = runtime
        .ensure_volume(engine::VolumeRequest {
            name: name.clone(),
            service_id: request.service_id,
            project_id: request.project_id,
            organization_id: request.organization_id,
            deployment_id: request.deployment_id.unwrap_or_default(),
            size_mb: request.size_mb,
        })
        .await;

    match result {
        Ok(state) => json_response(StatusCode::OK, &to_volume_info(&state)),
        Err(RuntimeError::InvalidVolume(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_volume_request", message)
        }
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "volume_create_failed",
            error.to_string(),
        ),
    }
}

pub async fn get_volume(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Query(query): Query<contract::GetVolumeQuery>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let size_mb = query.size_mb.unwrap_or(engine::MAX_VOLUME_SIZE_MB);
    match runtime.get_volume(&name, size_mb).await {
        Ok(state) if !state.exists => error_response(
            StatusCode::NOT_FOUND,
            "volume_not_found",
            "The Volume does not exist on this node.",
        ),
        Ok(state) => json_response(StatusCode::OK, &to_volume_info(&state)),
        Err(RuntimeError::InvalidVolume(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_volume_request", message)
        }
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "volume_read_failed",
            error.to_string(),
        ),
    }
}

pub async fn remove_volume(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.remove_volume(&name).await {
        Ok(removed) => json_response(StatusCode::OK, &contract::VolumeRemoval { name, removed }),
        Err(RuntimeError::InvalidVolume(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_volume_request", message)
        }
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) if error.to_string().to_lowercase().contains("in use") => error_response(
            StatusCode::CONFLICT,
            "volume_in_use",
            "Stop the Service before removing its Volume.",
        ),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "volume_remove_failed",
            error.to_string(),
        ),
    }
}

// ---------------------------------------------------------------------------
// Databases
// ---------------------------------------------------------------------------

pub async fn ensure_database(
    State(state): State<AppState>,
    Path(database_id): Path<String>,
    body: Bytes,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::DatabaseRequest =
        match parse_json(&body, "The Database request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };
    if request.database_id != database_id {
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid_database_request",
            "The databaseId in the path and the body must match.",
        );
    }

    let result = runtime
        .ensure_database(engine::DatabaseRequest {
            database_id,
            project_id: request.project_id,
            organization_id: request.organization_id,
            engine: request.engine.unwrap_or_default(),
            php_my_admin_hostname: request.php_my_admin_hostname.unwrap_or_default(),
            database_name: request.database_name,
            username: request.username,
            password: request.password,
            storage_limit_mb: request.storage_limit_mb,
        })
        .await;

    match result {
        Ok(state) => json_response(StatusCode::OK, &to_database_state(&state)),
        Err(RuntimeError::InvalidDatabase(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_database_request", message)
        }
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_create_failed",
            error.to_string(),
        ),
    }
}

pub async fn get_database(
    State(state): State<AppState>,
    Path(database_id): Path<String>,
    Query(query): Query<contract::GetDatabaseQuery>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let storage_limit_mb = query
        .storage_limit_mb
        .unwrap_or(engine::MAX_DATABASE_STORAGE_MB);
    match runtime.get_database(&database_id, storage_limit_mb).await {
        Ok(state) if state.status == "absent" => error_response(
            StatusCode::NOT_FOUND,
            "database_not_found",
            "The Database does not exist on this node.",
        ),
        Ok(state) => json_response(StatusCode::OK, &to_database_state(&state)),
        Err(RuntimeError::InvalidDatabase(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_database_request", message)
        }
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_read_failed",
            error.to_string(),
        ),
    }
}

pub async fn remove_database(
    State(state): State<AppState>,
    Path(database_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.remove_database(&database_id).await {
        Ok(removed) => json_response(
            StatusCode::OK,
            &contract::DatabaseRemoval {
                database_id,
                removed,
            },
        ),
        Err(RuntimeError::InvalidDatabase(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_database_request", message)
        }
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_remove_failed",
            error.to_string(),
        ),
    }
}

pub async fn rotate_database_password(
    State(state): State<AppState>,
    Path(database_id): Path<String>,
    body: Bytes,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::DatabasePasswordRequest =
        match parse_json(&body, "The rotation request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };

    let result = runtime
        .rotate_database_password(engine::DatabasePasswordRequest {
            database_id,
            engine: request.engine.unwrap_or_default(),
            password: request.password,
        })
        .await;

    match result {
        Ok(state) => json_response(StatusCode::OK, &to_database_state(&state)),
        Err(RuntimeError::InvalidDatabase(message)) => {
            error_response(StatusCode::BAD_REQUEST, "invalid_database_request", message)
        }
        Err(RuntimeError::UnknownDatabase) => error_response(
            StatusCode::NOT_FOUND,
            "database_not_found",
            "The Database has no container on this node.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_rotate_failed",
            error.to_string(),
        ),
    }
}

pub async fn ensure_database_proxy(
    State(state): State<AppState>,
    Path(database_id): Path<String>,
    body: Bytes,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::DatabaseProxyRequest =
        match parse_json(&body, "The proxy request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };
    if request.database_id != database_id {
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid_database_proxy_request",
            "The databaseId in the path and the body must match.",
        );
    }

    let result = runtime
        .ensure_database_proxy(engine::DatabaseProxyRequest {
            database_id,
            project_id: request.project_id,
            allowlist: request.allowlist,
            port: request.port.unwrap_or(0),
        })
        .await;

    match result {
        Ok(state) => json_response(StatusCode::OK, &to_database_proxy_state(&state)),
        Err(RuntimeError::InvalidDatabaseProxy(message)) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_database_proxy_request",
            message,
        ),
        Err(RuntimeError::UnknownDatabase) => error_response(
            StatusCode::NOT_FOUND,
            "database_not_found",
            "The Database has no running container on this node.",
        ),
        Err(RuntimeError::DatabaseProxyDisabled) => error_response(
            StatusCode::CONFLICT,
            "database_proxy_unsupported",
            "The public database proxy is not available.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_proxy_enable_failed",
            error.to_string(),
        ),
    }
}

pub async fn get_database_proxy(
    State(state): State<AppState>,
    Path(database_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.get_database_proxy(&database_id).await {
        Ok(state) => json_response(StatusCode::OK, &to_database_proxy_state(&state)),
        Err(RuntimeError::InvalidDatabaseProxy(message)) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_database_proxy_request",
            message,
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_proxy_read_failed",
            error.to_string(),
        ),
    }
}

pub async fn remove_database_proxy(
    State(state): State<AppState>,
    Path(database_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.remove_database_proxy(&database_id).await {
        Ok(removed) => json_response(
            StatusCode::OK,
            &contract::DatabaseProxyRemoval {
                database_id,
                removed,
            },
        ),
        Err(RuntimeError::InvalidDatabaseProxy(message)) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_database_proxy_request",
            message,
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_proxy_disable_failed",
            error.to_string(),
        ),
    }
}

// ---------------------------------------------------------------------------
// Storage buckets
// ---------------------------------------------------------------------------

pub async fn provision_storage_bucket(
    State(state): State<AppState>,
    Path(bucket_id): Path<String>,
    body: Bytes,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::StorageBucketRequest =
        match parse_json(&body, "The Storage Bucket request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };
    if request.bucket_name != bucket_id {
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid_storage_bucket_request",
            "The bucketId in the path and the bucketName in the body must match.",
        );
    }

    let result = runtime
        .provision_storage_bucket(engine::StorageBucketRequest {
            bucket_name: request.bucket_name,
            access_key: request.access_key,
            secret_key: request.secret_key,
            public: request.public,
            quota_mb: request.quota_mb,
        })
        .await;

    match result {
        Ok(state) => json_response(StatusCode::OK, &to_storage_bucket_state(&state)),
        Err(RuntimeError::InvalidStorageBucket(message)) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_storage_bucket_request",
            message,
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "storage_provision_failed",
            error.to_string(),
        ),
    }
}

pub async fn get_storage_bucket(
    State(state): State<AppState>,
    Path(bucket_id): Path<String>,
    Query(query): Query<contract::GetStorageBucketQuery>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let quota_mb = query.quota_mb.unwrap_or(engine::MAX_STORAGE_QUOTA_MB);
    if !(1..=engine::MAX_STORAGE_QUOTA_MB).contains(&quota_mb) {
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid_storage_bucket_request",
            "quotaMb must be between 1 and 1024.",
        );
    }

    match runtime.get_storage_bucket(&bucket_id, quota_mb).await {
        Ok(state) => json_response(StatusCode::OK, &to_storage_bucket_state(&state)),
        Err(RuntimeError::InvalidStorageBucket(message)) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_storage_bucket_request",
            message,
        ),
        Err(RuntimeError::UnknownStorageBucket) => error_response(
            StatusCode::NOT_FOUND,
            "storage_bucket_not_found",
            "The Storage Bucket does not exist on this node.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "storage_read_failed",
            error.to_string(),
        ),
    }
}

pub async fn remove_storage_bucket(
    State(state): State<AppState>,
    Path(bucket_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.remove_storage_bucket(&bucket_id).await {
        Ok(result) => json_response(
            StatusCode::OK,
            &contract::StorageBucketRemoval {
                bucket_id: result.bucket_id,
                removed: result.removed,
            },
        ),
        Err(RuntimeError::InvalidStorageBucket(message)) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_storage_bucket_request",
            message,
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "storage_remove_failed",
            error.to_string(),
        ),
    }
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

pub async fn get_service(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
) -> Response {
    let Some(runtime) = state.runtime.as_ref() else {
        return json_response(
            StatusCode::OK,
            &to_service_state(&engine::ServiceState {
                service_id,
                status: "absent".to_owned(),
                ..engine::ServiceState::default()
            }),
        );
    };

    match runtime.state(&service_id).await {
        Ok(state) => json_response(StatusCode::OK, &to_service_state(&state)),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "service_read_failed",
            error.to_string(),
        ),
    }
}

pub async fn remove_service(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.remove(&service_id).await {
        Ok(state) => json_response(StatusCode::OK, &to_service_state(&state)),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "service_remove_failed",
            error.to_string(),
        ),
    }
}

pub async fn stop_service(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
) -> Response {
    service_action(state, service_id, "stop").await
}

pub async fn start_service(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
) -> Response {
    service_action(state, service_id, "start").await
}

pub async fn restart_service(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
) -> Response {
    service_action(state, service_id, "restart").await
}

async fn service_action(state: AppState, service_id: String, action: &str) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let result = match action {
        "stop" => runtime.stop(&service_id).await,
        "start" => runtime.start(&service_id).await,
        _ => runtime.restart(&service_id).await,
    };

    match result {
        Ok(state) => json_response(StatusCode::OK, &to_service_state(&state)),
        Err(RuntimeError::UnknownService) => not_running(),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("service_{action}_failed"),
            error.to_string(),
        ),
    }
}

pub async fn suspend_service(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.suspend(&service_id).await {
        Ok(state) => json_response(StatusCode::OK, &to_service_state(&state)),
        Err(RuntimeError::UnknownService) => not_running(),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "service_suspend_failed",
            error.to_string(),
        ),
    }
}

pub async fn unsuspend_service(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
    body: Bytes,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    let request: contract::UnsuspendServiceRequest =
        match parse_json(&body, "The unsuspend request is not valid JSON.") {
            Ok(request) => request,
            Err(response) => return response,
        };

    match runtime.unsuspend(&service_id, request.restore).await {
        Ok(()) => match runtime.state(&service_id).await {
            Ok(state) => json_response(StatusCode::OK, &to_service_state(&state)),
            Err(RuntimeError::Unavailable) => runtime_unavailable(),
            Err(error) => error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "service_state_failed",
                error.to_string(),
            ),
        },
        Err(RuntimeError::UnknownService) => not_running(),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "service_unsuspend_failed",
            error.to_string(),
        ),
    }
}

pub async fn add_hostname(
    State(state): State<AppState>,
    Path((service_id, hostname)): Path<(String, String)>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.add_hostname(&service_id, &hostname).await {
        Ok(state) => json_response(StatusCode::OK, &to_service_hostname_state(&state)),
        Err(RuntimeError::InvalidHostname) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_hostname",
            "The hostname is not a valid domain name.",
        ),
        Err(RuntimeError::UnknownService) => not_running(),
        Err(RuntimeError::ServiceNotRunning) => error_response(
            StatusCode::CONFLICT,
            "service_not_running",
            "Deploy the Service before verifying its Custom Domain.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "hostname_add_failed",
            error.to_string(),
        ),
    }
}

pub async fn remove_hostname(
    State(state): State<AppState>,
    Path((service_id, hostname)): Path<(String, String)>,
) -> Response {
    let runtime = match runtime(&state) {
        Ok(runtime) => runtime,
        Err(response) => return response,
    };

    match runtime.remove_hostname(&service_id, &hostname).await {
        Ok(state) => json_response(StatusCode::OK, &to_service_hostname_state(&state)),
        Err(RuntimeError::InvalidHostname) => error_response(
            StatusCode::BAD_REQUEST,
            "invalid_hostname",
            "The hostname is not a valid domain name.",
        ),
        Err(RuntimeError::Unavailable) => runtime_unavailable(),
        Err(error) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "hostname_remove_failed",
            error.to_string(),
        ),
    }
}

pub async fn service_logs(
    State(state): State<AppState>,
    Path(service_id): Path<String>,
    Query(query): Query<contract::StreamServiceLogsQuery>,
) -> Response {
    let Some(runtime) = state.runtime.as_ref() else {
        return runtime_unavailable();
    };

    // Resolve the container before writing a status so an unknown Service still
    // gets a real error instead of an empty stream.
    if let Err(error) = runtime.state(&service_id).await {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "service_read_failed",
            error.to_string(),
        );
    }

    let tail = query.tail.unwrap_or(200);
    let receiver = match runtime.logs(&service_id, tail).await {
        Ok(receiver) => receiver,
        Err(RuntimeError::Unavailable) => return runtime_unavailable(),
        // The container disappeared between the state check and the stream; the
        // status line would already be sent, so end quietly.
        Err(_) => return empty_stream_response(),
    };

    let events = stream::unfold(receiver, |mut receiver| async move {
        let line = receiver.recv().await?;
        Some((
            Ok::<_, io::Error>(ndjson_line(&contract::RuntimeLogEvent {
                message: line.message,
                timestamp: Some(line.timestamp),
            })),
            receiver,
        ))
    });

    stream_response("application/x-ndjson", ndjson_body(events))
}

// ---------------------------------------------------------------------------
// Response mapping
// ---------------------------------------------------------------------------

fn runtime_unavailable() -> Response {
    error_response(
        StatusCode::SERVICE_UNAVAILABLE,
        "runtime_unavailable",
        "The runtime is not configured.",
    )
}

fn not_running() -> Response {
    error_response(
        StatusCode::NOT_FOUND,
        "service_not_running",
        "The Service has no container on this node.",
    )
}

fn build_not_found() -> Response {
    error_response(StatusCode::NOT_FOUND, "build_not_found", "Build not found.")
}

fn stream_response(content_type: &str, body: Body) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .body(body)
        .unwrap_or_else(|_| {
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "stream_unsupported",
                "Streaming is unavailable.",
            )
        })
        .into_response()
}

fn empty_stream_response() -> Response {
    stream_response("application/x-ndjson", Body::empty())
}

fn to_build(snapshot: &build::Snapshot) -> contract::Build {
    contract::Build {
        build_id: snapshot.build_id.clone(),
        commit_sha: option_string(&snapshot.commit_sha),
        error: option_string(&snapshot.error),
        finished_at: snapshot.finished_at.clone(),
        image_ref: option_string(&snapshot.image_ref),
        started_at: option_string(&snapshot.started_at),
        status: snapshot.status.clone(),
    }
}

fn to_deployment(result: &engine::DeployResult) -> contract::Deployment {
    contract::Deployment {
        container_id: option_string(&result.container_id),
        deployment_id: result.deployment_id.clone(),
        error: option_string(&result.error),
        hostname: option_string(&result.hostname),
        service_id: result.service_id.clone(),
        status: result.status.clone(),
    }
}

fn to_service_state(state: &engine::ServiceState) -> contract::ServiceState {
    contract::ServiceState {
        container_id: option_string(&state.container_id),
        deployment_id: option_string(&state.deployment_id),
        hostname: option_string(&state.hostname),
        restart_count: (state.restart_count > 0).then_some(state.restart_count),
        service_id: state.service_id.clone(),
        status: state.status.clone(),
    }
}

fn to_service_hostname_state(
    state: &engine::ServiceHostnameState,
) -> contract::ServiceHostnameState {
    contract::ServiceHostnameState {
        hostname: state.hostname.clone(),
        routed: state.routed,
        service_id: state.service_id.clone(),
    }
}

fn to_usage_report(report: &engine::UsageReport) -> contract::UsageReport {
    contract::UsageReport {
        captured_at: report.captured_at.clone(),
        databases: report
            .databases
            .iter()
            .map(|database| contract::DatabaseUsage {
                database_name: database.database_name.clone(),
                usage_mb: database.usage_mb,
            })
            .collect(),
        services: report
            .services
            .iter()
            .map(|service| contract::ServiceUsage {
                cpu_usage: service.cpu_usage as f32,
                memory_usage_mb: service.memory_usage_mb,
                service_id: service.service_id.clone(),
                volume_usage_mb: service.volume_usage_mb,
            })
            .collect(),
    }
}

fn to_volume_info(state: &engine::VolumeState) -> contract::VolumeInfo {
    contract::VolumeInfo {
        exists: state.exists,
        name: state.name.clone(),
        size_mb: state.size_mb,
        usage_mb: state.usage_mb,
    }
}

fn to_database_state(state: &engine::DatabaseState) -> contract::DatabaseState {
    let engine = match state.engine.as_str() {
        engine::DATABASE_ENGINE_MYSQL => engine::DATABASE_ENGINE_MYSQL,
        _ => engine::DATABASE_ENGINE_POSTGRES,
    };

    contract::DatabaseState {
        container_id: option_string(&state.container_id),
        database_id: state.database_id.clone(),
        engine: Some(engine.to_owned()),
        healthy: state.healthy,
        hostname: option_string(&state.hostname),
        over_quota: state.over_quota,
        php_my_admin_ready: state.php_my_admin_ready,
        status: state.status.clone(),
        storage_limit_mb: state.storage_limit_mb,
        usage_mb: state.usage_mb,
    }
}

fn to_database_proxy_state(state: &engine::DatabaseProxyState) -> contract::DatabaseProxyState {
    contract::DatabaseProxyState {
        allowlist: state.allowlist.clone(),
        database_id: state.database_id.clone(),
        enabled: state.enabled,
        port: (state.port > 0).then_some(state.port),
    }
}

fn to_storage_bucket_state(state: &engine::StorageBucketState) -> contract::StorageBucketState {
    contract::StorageBucketState {
        healthy: state.healthy,
        public: state.public,
        quota_mb: state.quota_mb,
        status: state.status.clone(),
        usage_mb: state.usage_mb,
    }
}

fn option_string(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_owned())
}

/// Timestamp helper kept here so a test can pin log lines later.
#[allow(dead_code)]
fn timestamp() -> String {
    now_rfc3339()
}
