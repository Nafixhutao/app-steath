use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;

use crate::config::Config;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug)]
pub struct ToolOutcome {
    /// The exact text the model will read. The Control Plane already shaped and
    /// truncated it, so this layer only enforces the hard cap.
    pub content: String,
    pub ok: bool,
    pub summary: Option<String>,
    pub href: Option<String>,
    pub error: Option<String>,
    pub truncated: bool,
}

#[derive(Deserialize)]
struct Envelope {
    data: Payload,
}

#[derive(Deserialize)]
struct Payload {
    ok: bool,
    #[serde(default)]
    output: String,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    href: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    truncated: bool,
}

fn sign(secret: &str, payload: &str) -> String {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .expect("HMAC accepts keys of any length");
    mac.update(payload.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// Calls the Control Plane tool endpoint. The body is signed rather than
/// authenticated with a user session: the Rust process never holds an admin
/// cookie, and the signature proves the call came from the agent for a run the
/// Control Plane itself started.
pub async fn call(
    client: &reqwest::Client,
    config: &Config,
    run_id: &str,
    admin_user_id: &str,
    name: &str,
    input: &Value,
) -> ToolOutcome {
    let body = json!({
        "runId": run_id,
        "adminUserId": admin_user_id,
        "name": name,
        "input": input,
    });
    let body = match serde_json::to_string(&body) {
        Ok(body) => body,
        Err(error) => {
            return failed(format!("could not encode tool input: {error}"));
        }
    };

    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
        .to_string();
    let signature = sign(&config.internal_secret, &format!("{timestamp}.{body}"));

    let response = client
        .post(&config.tool_endpoint)
        .header("content-type", "application/json")
        .header("x-assistant-timestamp", &timestamp)
        .header("x-assistant-signature", &signature)
        .body(body)
        .send()
        .await;

    let response = match response {
        Ok(response) => response,
        Err(error) => return failed(format!("tool gateway unreachable: {error}")),
    };

    let status = response.status();
    let raw = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return failed(format!(
            "tool gateway returned {status}: {}",
            crate::context::truncate(&raw, 300, "…")
        ));
    }

    match serde_json::from_str::<Envelope>(&raw) {
        Ok(Envelope { data }) => ToolOutcome {
            content: crate::context::truncate(
                &data.output,
                config.max_tool_result_chars,
                "\n…[tool output truncated]",
            ),
            ok: data.ok,
            summary: data.summary,
            href: data.href,
            error: data.error,
            truncated: data.truncated,
        },
        Err(error) => failed(format!("tool gateway returned an unreadable body: {error}")),
    }
}

fn failed(message: String) -> ToolOutcome {
    ToolOutcome {
        content: json!({ "error": message }).to_string(),
        ok: false,
        summary: None,
        href: None,
        error: Some(message),
        truncated: false,
    }
}
