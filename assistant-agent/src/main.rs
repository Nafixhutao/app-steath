mod catalog;
mod config;
mod context;
mod crypto;
mod db;
mod local_tools;
mod openai;
mod run;
mod storage;
mod tools;

use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use serde_json::{json, Value};
use tokio::sync::{mpsc, watch};

/// Signals the run when the response body is dropped. The agent otherwise keeps
/// looping after the admin presses Stop, because dropping an HTTP response does
/// not cancel a task that was spawned for it.
struct CancelOnDrop(watch::Sender<bool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        let _ = self.0.send(true);
    }
}
use tokio_stream::wrappers::UnboundedReceiverStream;
use tokio_stream::StreamExt;

use crate::catalog::{CatalogCache, ModelInfo};
use crate::config::{Config, Provider};
use crate::db::Database;
use crate::run::RunRequest;

#[derive(Clone)]
struct AppState {
    config: Arc<Config>,
    client: reqwest::Client,
    catalog: Arc<CatalogCache>,
    /// Read-only platform data for tools that run in this process. Missing means
    /// the tool falls back to the Control Plane endpoint.
    db: Option<Arc<Database>>,
}

fn authorized(headers: &HeaderMap, state: &AppState) -> bool {
    let provided = headers
        .get("x-assistant-secret")
        .and_then(|value| value.to_str().ok());
    match provided {
        Some(value) => {
            let expected = state.config.internal_secret.as_bytes();
            let value = value.as_bytes();
            value.len() == expected.len()
                && value
                    .iter()
                    .zip(expected)
                    .fold(0u8, |acc, (left, right)| acc | (left ^ right))
                    == 0
        }
        None => false,
    }
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "model": state.config.default_model,
    }))
}

fn catalog_payload(entries: &[ModelInfo]) -> Value {
    json!({
        "models": entries
            .iter()
            .map(|entry| json!({
                "id": entry.id,
                "contextWindow": entry.context_window,
                "maxOutputTokens": entry.max_output,
                "tools": entry.tools,
                "chat": entry.chat,
                "vision": entry.vision,
                "reasoning": entry.reasoning,
                "canDisableThinking": entry.thinking_can_disable,
                "thinkingLevels": entry.thinking_levels,
            }))
            .collect::<Vec<_>>(),
    })
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ModelsRequest {
    /// Missing means the deployment provider.
    #[serde(default)]
    provider: Option<Provider>,
}

/// The deployment provider. Kept for a Control Plane that has not imported a
/// provider yet, and for the health check.
async fn models(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if !authorized(&headers, &state) {
        return StatusCode::UNAUTHORIZED.into_response();
    }

    let entries = state
        .catalog
        .list(&state.client, &state.config.provider())
        .await;
    Json(catalog_payload(&entries)).into_response()
}

/// The provider chosen in the Admin Console. The Control Plane sends the
/// resolved credential here so a provider can be added without a redeploy.
async fn models_with_provider(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ModelsRequest>,
) -> Response {
    if !authorized(&headers, &state) {
        return StatusCode::UNAUTHORIZED.into_response();
    }

    let provider = request.provider.unwrap_or_else(|| state.config.provider());
    let entries = state.catalog.list(&state.client, &provider).await;
    Json(catalog_payload(&entries)).into_response()
}

async fn runs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RunRequest>,
) -> Response {
    if !authorized(&headers, &state) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if request.run_id.trim().is_empty() || request.admin_user_id.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "run_id and admin_user_id are required" })),
        )
            .into_response();
    }

    let (sender, receiver) = mpsc::unbounded_channel::<run::Event>();
    let (cancel_tx, cancel_rx) = watch::channel(false);
    tokio::spawn(run::execute(
        state.config.clone(),
        state.client.clone(),
        state.catalog.clone(),
        state.db.clone(),
        request,
        sender,
        cancel_rx,
    ));

    let cancel = CancelOnDrop(cancel_tx);
    let body = UnboundedReceiverStream::new(receiver).map(move |event| {
        // Keeping the guard alive ties the run's lifetime to this stream.
        let _guard = &cancel;
        let mut line = serde_json::to_string(&event).unwrap_or_else(|_| {
            r#"{"type":"error","code":"encode_failed","message":"event encoding failed"}"#
                .to_string()
        });
        line.push('\n');
        Ok::<Bytes, std::convert::Infallible>(Bytes::from(line))
    });

    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "application/x-ndjson")
        .header("cache-control", "no-store")
        // Caddy and any intermediate proxy must not buffer a token stream.
        .header("x-accel-buffering", "no")
        .body(axum::body::Body::from_stream(body))
        .expect("static response headers are valid")
}

type HmacSha256 = Hmac<Sha256>;

/// The Control Plane signs the JSON body and a timestamp, exactly like the tool
/// gateway it calls in the other direction. Only the two containers hold the
/// secret, so a request that reaches this port from anywhere else is rejected
/// before it can name an admin or touch a transcript.
fn internal_signature_ok(state: &AppState, headers: &HeaderMap, body: &[u8]) -> bool {
    let timestamp = headers
        .get("x-assistant-timestamp")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let signature = headers
        .get("x-assistant-signature")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");

    let Ok(seconds) = timestamp.parse::<i64>() else {
        return false;
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0);
    if (now - seconds).abs() > 90 {
        return false;
    }

    let Ok(mut mac) = HmacSha256::new_from_slice(state.config.internal_secret.as_bytes()) else {
        return false;
    };
    mac.update(timestamp.as_bytes());
    mac.update(b".");
    mac.update(body);
    let expected = hex::encode(mac.finalize().into_bytes());
    expected.len() == signature.len()
        && expected
            .as_bytes()
            .iter()
            .zip(signature.as_bytes())
            .fold(0u8, |acc, (left, right)| acc | (left ^ right))
            == 0
}

/// Storage operations the Control Plane delegates here: transcripts, usage, and
/// provider rows including the sealed key. It is the same trust boundary as the
/// tool gateway, just in the other direction.
async fn internal(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let unauthorized = || {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "error": {
                    "code": "invalid_signature",
                    "message": "The assistant request signature is invalid.",
                }
            })),
        )
            .into_response()
    };
    if !internal_signature_ok(&state, &headers, &body) {
        return unauthorized();
    }

    let Some(database) = state.db.as_ref() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "error": {
                    "code": "assistant_storage_unavailable",
                    "message": "The assistant has no database connection.",
                }
            })),
        )
            .into_response();
    };

    let db = match database.get().await {
        Ok(db) => db,
        Err(error) => {
            eprintln!("assistant database unavailable: {error}");
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({
                    "error": {
                        "code": "assistant_storage_unavailable",
                        "message": "The assistant has no database connection.",
                    }
                })),
            )
                .into_response();
        }
    };

    let payload: Value = match serde_json::from_slice(&body) {
        Ok(payload) => payload,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({
                    "error": { "code": "invalid_body", "message": "Invalid assistant request body." }
                })),
            )
                .into_response()
        }
    };

    let op = payload.get("op").and_then(Value::as_str).unwrap_or("");
    // Conversation rows are scoped per admin and validate `adminUserId`
    // themselves; provider rows are global, so their ops must work without one.
    match storage::handle(&db, op, &payload).await {
        Ok(data) => Json(json!({ "data": data })).into_response(),
        Err(error) => (
            StatusCode::from_u16(error.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            Json(json!({ "error": { "code": error.code, "message": error.message } })),
        )
            .into_response(),
    }
}

#[tokio::main]
async fn main() {
    let config = Arc::new(Config::from_env());
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(config.request_timeout_ms))
        .build()
        .expect("the HTTP client configuration is static");

    // Dial lazily so a PostgreSQL restart does not leave a dead client in
    // `state.db` for the lifetime of the container. The first tool or storage
    // call reconnects.
    let db = config
        .database_url
        .as_ref()
        .map(|url| Arc::new(Database::new(url.clone())));

    let state = AppState {
        config: config.clone(),
        client,
        catalog: Arc::new(CatalogCache::new()),
        db,
    };

    // Warm the provider catalog while the listener starts: the upstream
    // /models call takes seconds, and the first admin request should not pay it.
    let warm = state.clone();
    tokio::spawn(async move {
        warm.catalog
            .list(&warm.client, &warm.config.provider())
            .await;
    });

    let app = Router::new()
        .route("/health", get(health))
        .route("/models", get(models).post(models_with_provider))
        .route("/runs", post(runs))
        .route("/internal", post(internal))
        .layer(DefaultBodyLimit::max(8 * 1024 * 1024))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&config.listen)
        .await
        .unwrap_or_else(|error| {
            eprintln!("cannot bind {}: {error}", config.listen);
            std::process::exit(1);
        });

    eprintln!(
        "assistant agent listening on {} (model {}, {} max steps)",
        config.listen, config.default_model, config.max_steps
    );

    axum::serve(listener, app)
        .await
        .expect("the HTTP server stopped unexpectedly");
}
