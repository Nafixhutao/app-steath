use hmac::{Hmac, KeyInit, Mac};
use laravel::http::client::{self, PendingRequest};
use laravel::prelude::*;
use serde_json::Value;
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

/// The signed bridge to the separate Codex runtime. The runtime executes code on
/// customer repositories, so it never holds a platform credential and the web
/// process never holds the Docker socket: every call names the Organization that
/// owns the session and carries `timestamp.method.path` signed with a shared key.
fn secret() -> Option<String> {
    let secret = std::env::var("AI_AGENT_RUNTIME_SECRET").ok()?;
    let secret = secret.trim().to_owned();
    (!secret.is_empty()).then_some(secret)
}

fn base_url() -> Option<String> {
    let base = std::env::var("AI_AGENT_RUNTIME_URL").ok()?;
    let base = base.trim().trim_end_matches('/').to_owned();
    (!base.is_empty()).then_some(base)
}

/// Whether this deployment has a runtime at all. The dashboard renders a setup
/// notice instead of a broken chat when it does not.
#[must_use]
pub fn configured() -> bool {
    secret().is_some() && base_url().is_some()
}

fn require_config() -> laravel::Result<(String, String)> {
    match (base_url(), secret()) {
        (Some(base), Some(secret)) => Ok((base, secret)),
        _ => Err(laravel::abort_with(
            StatusCode::SERVICE_UNAVAILABLE,
            "The AI Agent runtime is not configured on this deployment.",
        )),
    }
}

fn signature(secret: &str, timestamp: &str, method: &str, path: &str) -> String {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(format!("{timestamp}.{method}.{path}").as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

fn request(method: &str, path: &str) -> laravel::Result<PendingRequest> {
    let (base, secret) = require_config()?;
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default()
        .to_string();
    let signature = signature(&secret, &timestamp, method, path);

    Ok(client::base_url(base)
        .header("x-agent-timestamp", &timestamp)
        .header("x-agent-signature", &signature)
        .accept_json()
        .timeout(60.seconds()))
}

/// Sends one call and unwraps the runtime's `{ data }` envelope. A refused call
/// keeps the runtime's status and message so the dashboard can explain it.
async fn call(method: &str, path: &str, body: Option<&Value>) -> laravel::Result<Value> {
    let builder = request(method, path)?;
    let builder = match method {
        "GET" => builder.get(path),
        "POST" => builder.post(path),
        "DELETE" => builder.delete(path),
        _ => builder.get(path),
    };
    let builder = match body {
        Some(body) => builder.json(body),
        None => builder,
    };

    let response = builder.await.map_err(|_| {
        laravel::abort_with(
            StatusCode::SERVICE_UNAVAILABLE,
            "The AI Agent runtime cannot be reached.",
        )
    })?;

    let body = String::from_utf8_lossy(response.bytes()).into_owned();
    let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);

    if !response.successful() {
        let message = parsed["error"]["message"]
            .as_str()
            .unwrap_or("AI Agent runtime menolak permintaan.");
        return Err(laravel::abort_with(response.status(), message));
    }

    parsed
        .get("data")
        .cloned()
        .ok_or_else(|| laravel::abort_with(StatusCode::BAD_GATEWAY, "The AI Agent runtime returned no data."))
}

pub async fn info() -> laravel::Result<Value> {
    call("GET", "/v1/info", None).await
}

pub async fn list_sessions(organization_id: &str) -> laravel::Result<Vec<Value>> {
    let path = format!("/v1/sessions?organizationId={organization_id}");
    let data = call("GET", &path, None).await?;

    Ok(data["sessions"].as_array().cloned().unwrap_or_default())
}

pub async fn get_session(organization_id: &str, session_id: &str) -> laravel::Result<Value> {
    let path = format!(
        "/v1/sessions/{}?organizationId={organization_id}",
        url_segment(session_id)
    );
    let data = call("GET", &path, None).await?;

    data.get("session").cloned().ok_or_else(|| {
        laravel::abort_with(
            StatusCode::BAD_GATEWAY,
            "The agent session was not found in the response.",
        )
    })
}

pub async fn create_session(
    organization_id: &str,
    user_id: &str,
    title: &str,
    repo_url: &str,
    base_ref: &str,
    branch: Option<&str>,
    model: Option<&str>,
) -> laravel::Result<Value> {
    let mut body = serde_json::json!({
        "organizationId": organization_id,
        "userId": user_id,
        "title": title,
        "repoUrl": repo_url,
        "baseRef": base_ref,
    });
    if let Some(branch) = branch {
        body["branch"] = Value::String(branch.to_owned());
    }
    if let Some(model) = model {
        body["model"] = Value::String(model.to_owned());
    }

    call("POST", "/v1/sessions", Some(&body)).await
}

pub async fn delete_session(organization_id: &str, session_id: &str) -> laravel::Result<()> {
    let path = format!(
        "/v1/sessions/{}?organizationId={organization_id}",
        url_segment(session_id)
    );
    call("DELETE", &path, None).await.map(|_| ())
}

pub async fn prompt(organization_id: &str, session_id: &str, prompt: &str) -> laravel::Result<()> {
    let path = format!("/v1/sessions/{}/prompt", url_segment(session_id));
    let body = serde_json::json!({ "organizationId": organization_id, "prompt": prompt });

    call("POST", &path, Some(&body)).await.map(|_| ())
}

pub async fn interrupt(organization_id: &str, session_id: &str) -> laravel::Result<()> {
    let path = format!("/v1/sessions/{}/interrupt", url_segment(session_id));
    let body = serde_json::json!({ "organizationId": organization_id });

    call("POST", &path, Some(&body)).await.map(|_| ())
}

pub async fn diff(organization_id: &str, session_id: &str) -> laravel::Result<Value> {
    let path = format!(
        "/v1/sessions/{}/diff?organizationId={organization_id}",
        url_segment(session_id)
    );
    let data = call("GET", &path, None).await?;

    data.get("diff")
        .cloned()
        .ok_or_else(|| laravel::abort_with(StatusCode::BAD_GATEWAY, "The agent diff was not found in the response."))
}

/// Opens the runtime's cursor-based NDJSON stream. The handler turns each line
/// into one SSE event so the browser can use `EventSource` and reconnect with a
/// cursor instead of parsing a raw byte stream.
pub async fn open_events(
    organization_id: &str,
    session_id: &str,
    after: i64,
) -> laravel::Result<laravel::http::client::StreamedResponse> {
    let path = format!(
        "/v1/sessions/{}/events?organizationId={organization_id}&after={}",
        url_segment(session_id),
        after.max(0)
    );

    let response = request("GET", &path)?.get(&path).stream().await.map_err(|_| {
        laravel::abort_with(
            StatusCode::SERVICE_UNAVAILABLE,
            "The AI Agent event stream cannot be opened.",
        )
    })?;

    if !response.successful() {
        return Err(laravel::abort_with(
            response.status(),
            "AI Agent runtime menolak stream event.",
        ));
    }

    Ok(response)
}

/// Percent-encodes one path segment so a session id cannot escape its path or
/// forge the query the signature covers.
fn url_segment(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(char::from(byte));
            }
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
}
