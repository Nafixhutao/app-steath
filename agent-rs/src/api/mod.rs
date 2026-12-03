//! The versioned HTTP API in `contracts/agent.openapi.yaml`.
//!
//! Every route is guarded by the same bearer token. The API depends on the
//! runtime and scanner through their traits, so the handlers can be exercised
//! with fakes while the Docker-backed implementations land.

pub mod contract;
mod handlers;
mod router;

use std::sync::Arc;

use axum::Json;
use axum::body::Bytes;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde::de::DeserializeOwned;
use subtle::ConstantTimeEq;

use crate::build;
use crate::hostmetrics;
use crate::node;
use crate::runtime::Runtime;
use crate::scanner;

pub use router::router;

/// Everything a handler needs. The runtime and scanner are optional so a
/// partial rollout can serve health, node and Build routes before the Docker
/// side is wired; the corresponding routes answer 503 until they are set.
#[derive(Clone)]
pub struct AppState {
    pub token: Arc<str>,
    pub builds: Arc<build::Manager>,
    pub node: Arc<node::NodeInfo>,
    pub runtime: Option<Arc<dyn Runtime>>,
    pub scanner: Option<Arc<scanner::Scanner>>,
    pub host_metrics: Option<Arc<hostmetrics::Collector>>,
}

pub(crate) fn json_response<T: Serialize>(status: StatusCode, value: &T) -> Response {
    (status, Json(value)).into_response()
}

pub(crate) fn error_response(
    status: StatusCode,
    code: impl Into<String>,
    message: impl Into<String>,
) -> Response {
    json_response(
        status,
        &contract::ErrorBody {
            error: message.into(),
            code: Some(code.into()),
        },
    )
}

/// Parses a request body, replacing Axum's default rejection with the contract's
/// `invalid_body` envelope.
pub(crate) fn parse_json<T: DeserializeOwned>(bytes: &[u8], message: &str) -> Result<T, Response> {
    serde_json::from_slice(bytes)
        .map_err(|_| error_response(StatusCode::BAD_REQUEST, "invalid_body", message))
}

pub(crate) fn runtime(state: &AppState) -> Result<&Arc<dyn Runtime>, Response> {
    state.runtime.as_ref().ok_or_else(|| {
        error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "runtime_unavailable",
            "The runtime is not configured.",
        )
    })
}

pub(crate) fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }

    left.ct_eq(right).into()
}

/// A body that yields one `Bytes` chunk per log event, as newline-delimited JSON.
pub(crate) fn ndjson_body<S>(stream: S) -> axum::body::Body
where
    S: futures_util::Stream<Item = Result<Bytes, std::io::Error>> + Send + 'static,
{
    axum::body::Body::from_stream(stream)
}

/// Encodes one event as a single NDJSON line.
pub(crate) fn ndjson_line<T: Serialize>(value: &T) -> Bytes {
    let mut payload = serde_json::to_vec(value).unwrap_or_default();
    payload.push(b'\n');
    Bytes::from(payload)
}
