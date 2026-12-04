use laravel::db;
use laravel::prelude::*;
use serde_json::json;

use crate::http::handlers::{nodes, phpmyadmin};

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

    // The phpMyAdmin host rewrites its `/_sso` bridge here. The one-time token
    // is the credential. This must stay outside the web group: its cookies are
    // phpMyAdmin's own, and Web's `EncryptCookies` would encrypt them.
    route.get("/phpmyadmin/sso", phpmyadmin::sso);
}
