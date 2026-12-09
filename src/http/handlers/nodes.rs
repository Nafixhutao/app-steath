use laravel::prelude::*;
use serde_json::{Value, json};

use crate::platform::nodes;

/// The Node Agent sends its capacity on every heartbeat. The body is optional:
/// the timestamp alone already proves the agent is alive.
#[laravel::input]
#[validate(anyone)]
pub struct HeartbeatBody {
    pub capacity: Option<Value>,
}

/// Heartbeats authenticate with the shared Agent token instead of a session,
/// because the agent is not a User. The response keeps the old `{ "data": … }`
/// envelope so a stock agent needs no response parsing.
pub async fn heartbeat(request: Request) -> laravel::Result<Json<Value>> {
    let Some(token) = request.bearer_token() else {
        laravel::abort!(401, "Missing Node Agent token.");
    };
    let Some(name) = nodes::authenticate_token(token).await? else {
        laravel::abort!(401, "Node Agent token rejected.");
    };
    let Some(config) = nodes::config() else {
        laravel::abort!(500, "The Node Agent is not configured yet.");
    };

    // A heartbeat without a body is still useful, so an unreadable body falls
    // back to an empty capacity instead of rejecting the report.
    let capacity = request
        .json::<HeartbeatBody>()
        .ok()
        .and_then(|body| body.capacity)
        .filter(|value| !value.is_null())
        .unwrap_or_else(|| json!({}));

    let summary = nodes::record_heartbeat(&config, &name, capacity).await?;

    Ok(Json(json!({
        "data": {
            "id": summary.id,
            "name": summary.name,
            "status": summary.status,
            "lastSeenAt": summary.last_seen_at,
            "capacity": summary.capacity,
        }
    })))
}
