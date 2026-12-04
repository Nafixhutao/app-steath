use std::convert::Infallible;

use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;

use crate::{
    auth,
    events::{is_obsolete_notice, AgentEvent},
    session::CreateSessionInput,
    AppState,
};

pub fn router(state: AppState) -> Router {
    let protected = Router::new()
        .route("/v1/info", get(info))
        .route("/v1/sessions", get(list_sessions).post(create_session))
        .route(
            "/v1/sessions/{session_id}",
            get(get_session).delete(delete_session),
        )
        .route("/v1/sessions/{session_id}/prompt", post(prompt))
        .route("/v1/sessions/{session_id}/interrupt", post(interrupt))
        .route("/v1/sessions/{session_id}/events", get(events))
        .route("/v1/sessions/{session_id}/diff", get(diff))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::require_signed,
        ));

    Router::new()
        .route("/health", get(health))
        .merge(protected)
        .with_state(state)
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn info(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "data": {
            "service": "stealth-agent-runtime",
            "codexVersion": state.registry.codex_version(),
            "activeSessions": state.registry.session_count(),
            "maxSessions": state.registry.max_sessions(),
        }
    }))
}

#[derive(Deserialize)]
struct OrgQuery {
    #[serde(rename = "organizationId")]
    organization_id: String,
}

async fn list_sessions(State(state): State<AppState>, Query(query): Query<OrgQuery>) -> Response {
    if query.organization_id.trim().is_empty() {
        return failure(
            StatusCode::BAD_REQUEST,
            "organization_required",
            "organizationId is required",
        );
    }
    let sessions = state.registry.list(query.organization_id.trim()).await;
    ok(json!({ "sessions": sessions }))
}

async fn create_session(
    State(state): State<AppState>,
    Json(body): Json<CreateSessionInput>,
) -> Response {
    if body.organization_id.trim().is_empty() || body.user_id.trim().is_empty() {
        return failure(
            StatusCode::BAD_REQUEST,
            "invalid_body",
            "organizationId and userId are required",
        );
    }
    match state.registry.create(body).await {
        Ok(record) => (StatusCode::ACCEPTED, Json(json!({ "data": record }))).into_response(),
        Err(error) => failure(StatusCode::BAD_REQUEST, "session_create_failed", &error),
    }
}

async fn get_session(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
    Query(query): Query<OrgQuery>,
) -> Response {
    match state
        .registry
        .record_for_org(&session_id, query.organization_id.trim())
        .await
    {
        Some(record) => ok(json!({ "session": record })),
        None => failure(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session not found.",
        ),
    }
}

async fn delete_session(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
    Query(query): Query<OrgQuery>,
) -> Response {
    match state
        .registry
        .get_for_org(&session_id, query.organization_id.trim())
        .await
    {
        Some(session) => {
            state.registry.delete(&session).await;
            ok(json!({ "deleted": true }))
        }
        None => failure(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session not found.",
        ),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromptBody {
    organization_id: String,
    prompt: String,
}

async fn prompt(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
    Json(body): Json<PromptBody>,
) -> Response {
    let Some(session) = state
        .registry
        .get_for_org(&session_id, body.organization_id.trim())
        .await
    else {
        return failure(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session not found.",
        );
    };
    match state.registry.prompt(&session, body.prompt).await {
        Ok(()) => (
            StatusCode::ACCEPTED,
            Json(json!({ "data": { "accepted": true } })),
        )
            .into_response(),
        Err(error) if error.contains("already working") => {
            failure(StatusCode::CONFLICT, "session_busy", &error)
        }
        Err(error) if error.contains("not ready") => {
            failure(StatusCode::CONFLICT, "workspace_not_ready", &error)
        }
        Err(error) => failure(StatusCode::BAD_REQUEST, "invalid_prompt", &error),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OrgBody {
    organization_id: String,
}

async fn interrupt(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
    Json(body): Json<OrgBody>,
) -> Response {
    let Some(session) = state
        .registry
        .get_for_org(&session_id, body.organization_id.trim())
        .await
    else {
        return failure(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session not found.",
        );
    };
    state.registry.interrupt(&session).await;
    ok(json!({ "interrupted": true }))
}

async fn diff(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
    Query(query): Query<OrgQuery>,
) -> Response {
    let Some(session) = state
        .registry
        .get_for_org(&session_id, query.organization_id.trim())
        .await
    else {
        return failure(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session not found.",
        );
    };
    match state.registry.diff(&session).await {
        Ok(summary) => ok(json!({ "diff": summary })),
        Err(error) => failure(StatusCode::CONFLICT, "diff_unavailable", &error),
    }
}

#[derive(Deserialize)]
struct EventQuery {
    #[serde(rename = "organizationId")]
    organization_id: String,
    after: Option<i64>,
}

async fn events(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
    Query(query): Query<EventQuery>,
) -> Response {
    let Some(session) = state
        .registry
        .get_for_org(&session_id, query.organization_id.trim())
        .await
    else {
        return failure(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session not found.",
        );
    };

    let after = query.after.unwrap_or(0).max(0);
    let mut receiver = state.registry.subscribe(&session).await;
    let dir = state.config.data_dir.join("sessions").join(&session_id);
    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, Infallible>>(128);
    // Cloudflare terminates an HTTP response after ~100 seconds without bytes.
    // A comment frame keeps an idle session's stream open; the browser skips
    // lines that are not JSON, so it never renders as an event.
    let mut heartbeat = tokio::time::interval_at(
        tokio::time::Instant::now() + std::time::Duration::from_secs(15),
        std::time::Duration::from_secs(15),
    );
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    tokio::spawn(async move {
        let mut last_sent = after;
        let path = dir.join("events.jsonl");
        if let Ok(raw) = tokio::fs::read_to_string(&path).await {
            for line in raw.lines() {
                let Ok(event) = serde_json::from_str::<AgentEvent>(line) else {
                    continue;
                };
                if event.seq <= after {
                    continue;
                }
                last_sent = last_sent.max(event.seq);
                if is_obsolete_notice(&event) {
                    continue;
                }
                if send_event(&tx, &event).await.is_err() {
                    return;
                }
            }
        }

        loop {
            tokio::select! {
                received = receiver.recv() => match received {
                    Ok(event) => {
                        if event.seq <= last_sent {
                            continue;
                        }
                        last_sent = event.seq;
                        if is_obsolete_notice(&event) {
                            continue;
                        }
                        if send_event(&tx, &event).await.is_err() {
                            return;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
                },
                _ = heartbeat.tick() => {
                    if tx.send(Ok(b": keep-alive\n".to_vec())).await.is_err() {
                        return;
                    }
                }
            }
        }
    });

    let stream = ReceiverStream::new(rx).map(|item| item);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store, no-transform")
        .header("X-Accel-Buffering", "no")
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn send_event(
    tx: &mpsc::Sender<Result<Vec<u8>, Infallible>>,
    event: &AgentEvent,
) -> Result<(), ()> {
    let mut bytes = match serde_json::to_vec(event) {
        Ok(bytes) => bytes,
        Err(_) => return Err(()),
    };
    bytes.push(b'\n');
    tx.send(Ok(bytes)).await.map_err(|_| ())
}

fn ok(data: Value) -> Response {
    (StatusCode::OK, Json(json!({ "data": data }))).into_response()
}

fn failure(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({ "error": { "code": code, "message": message } })),
    )
        .into_response()
}
