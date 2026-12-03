use laravel::db;
use laravel::prelude::*;
use serde_json::json;

use crate::http::handlers::nodes;

/// The health probe the old Control Plane exposed, kept wire-compatible for the
/// tunnel and deploy checks.
pub async fn show() -> laravel::Result<Json<serde_json::Value>> {
    let migrations = db::table("migrations").count().await?;

    Ok(Json(json!({
        "status": "ok",
        "database": "ok",
        "migrations": if migrations > 0 { "ok" } else { "pending" },
    })))
}

pub fn routes(route: &mut Router) {
    route.get("/version", async || Json(json!({ "laravel": laravel::VERSION })));
    route.get("/health", show);

    // The Node Agent proves it is alive here; the token is a bearer credential,
    // not a session, so this stays outside the web middleware stack.
    route.post("/nodes/heartbeat", nodes::heartbeat);
}
