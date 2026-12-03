use axum::Router;
use axum::extract::{Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{delete, get, post, put};

use super::{AppState, constant_time_eq, error_response, handlers};

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/v1/health", get(handlers::health))
        .route("/v1/node", get(handlers::node))
        .route("/v1/usage", get(handlers::usage))
        .route("/v1/host-metrics", get(handlers::host_metrics))
        .route("/v1/backups", post(handlers::create_backup))
        .route("/v1/backups/{backupId}", delete(handlers::remove_backup))
        .route(
            "/v1/backups/{backupId}/content",
            get(handlers::backup_content),
        )
        .route("/v1/restores/{restoreId}", post(handlers::restore_backup))
        .route("/v1/builds", post(handlers::start_build))
        .route(
            "/v1/builds/{buildId}",
            get(handlers::get_build).delete(handlers::cancel_build),
        )
        .route("/v1/builds/{buildId}/logs", get(handlers::build_logs))
        .route("/v1/deployments", post(handlers::deploy))
        .route(
            "/v1/deployments/{deploymentId}/cancel",
            post(handlers::cancel_deployment),
        )
        .route("/v1/scans", post(handlers::scan))
        .route(
            "/v1/services/{serviceId}",
            get(handlers::get_service).delete(handlers::remove_service),
        )
        .route(
            "/v1/services/{serviceId}/stop",
            post(handlers::stop_service),
        )
        .route(
            "/v1/services/{serviceId}/start",
            post(handlers::start_service),
        )
        .route(
            "/v1/services/{serviceId}/restart",
            post(handlers::restart_service),
        )
        .route(
            "/v1/services/{serviceId}/suspend",
            post(handlers::suspend_service),
        )
        .route(
            "/v1/services/{serviceId}/unsuspend",
            post(handlers::unsuspend_service),
        )
        .route(
            "/v1/services/{serviceId}/hostnames/{hostname}",
            put(handlers::add_hostname).delete(handlers::remove_hostname),
        )
        .route("/v1/services/{serviceId}/logs", get(handlers::service_logs))
        .route(
            "/v1/volumes/{name}",
            put(handlers::ensure_volume)
                .get(handlers::get_volume)
                .delete(handlers::remove_volume),
        )
        .route(
            "/v1/databases/{databaseId}",
            put(handlers::ensure_database)
                .get(handlers::get_database)
                .delete(handlers::remove_database),
        )
        .route(
            "/v1/databases/{databaseId}/rotate",
            post(handlers::rotate_database_password),
        )
        .route(
            "/v1/databases/{databaseId}/proxy",
            put(handlers::ensure_database_proxy)
                .get(handlers::get_database_proxy)
                .delete(handlers::remove_database_proxy),
        )
        .route(
            "/v1/storage/buckets/{bucketId}",
            put(handlers::provision_storage_bucket)
                .get(handlers::get_storage_bucket)
                .delete(handlers::remove_storage_bucket),
        )
        .layer(middleware::from_fn_with_state(state.clone(), authorize))
        .with_state(state)
}

/// The Agent is reachable only with the exact bearer token. The comparison is
/// constant-time so a wrong token cannot be guessed byte by byte.
async fn authorize(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let expected = format!("Bearer {}", state.token);
    let provided = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();

    if !constant_time_eq(provided.as_bytes(), expected.as_bytes()) {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "Missing or invalid token.",
        );
    }

    next.run(request).await
}
