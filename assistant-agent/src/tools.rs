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
    /// The tool answered definitively (invalid input, unknown target), so the
    /// Control Plane fallback must not be attempted: it would return the same
    /// rejection after a signed round trip.
    pub definitive: bool,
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
            definitive: false,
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
        definitive: false,
    }
}

/// `platform_overview` reads the same projections the admin Overview page does:
/// instance/node health, job counters, and the newest deployments. It runs here
/// so the model-facing backend no longer needs the Node tool endpoint for the
/// most common question.
pub async fn platform_overview(
    db: &tokio_postgres::Client,
    redis_url: Option<&str>,
    max_chars: usize,
) -> ToolOutcome {
    let health = match db
        .query_one(
            r#"
            SELECT
              (SELECT to_regclass('public."user"') IS NOT NULL) AS db_ok,
              n."status" AS node_status,
              EXTRACT(EPOCH FROM (now() - n."lastSeenAt"))::bigint AS node_age_seconds,
              to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS checked_at
            FROM (SELECT 1) one
            LEFT JOIN "node" n ON n."id" = (SELECT "id" FROM "node" ORDER BY "createdAt" LIMIT 1)
            "#,
            &[],
        )
        .await
    {
        Ok(row) => row,
        Err(error) => return failed(format!("platform_overview health query failed: {error}")),
    };

    let counts = match db
        .query_one(
            r#"
            SELECT jsonb_build_object(
              'active_deployments', (
                SELECT count(*) FROM "deployment" d
                WHERE d."status" IN ('queued', 'building', 'deploying')
              ),
              'queued_jobs', (SELECT count(*) FROM "job" j WHERE j."status" = 'queued'),
              'running_jobs', (SELECT count(*) FROM "job" j WHERE j."status" = 'running'),
              'failed_jobs', (SELECT count(*) FROM "job" j WHERE j."status" = 'failed')
            ) AS counts
            "#,
            &[],
        )
        .await
    {
        Ok(row) => row.get::<_, Value>("counts"),
        Err(error) => return failed(format!("platform_overview operation query failed: {error}")),
    };

    let recent = match db
        .query(
            r#"
            SELECT d."id",
                   s."name" AS app_name,
                   (row_number() OVER (PARTITION BY d."serviceId" ORDER BY d."createdAt"))::int AS version,
                   d."status",
                   CASE WHEN d."imageRef" IS NOT NULL THEN 'succeeded' ELSE 'pending' END AS build_status,
                   to_char(d."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
            FROM "deployment" d
            JOIN "service" s ON s."id" = d."serviceId"
            ORDER BY d."createdAt" DESC
            LIMIT 8
            "#,
            &[],
        )
        .await
    {
        Ok(rows) => rows,
        Err(error) => return failed(format!("platform_overview deployment query failed: {error}")),
    };

    let db_ok: bool = health.get("db_ok");
    let node_status: Option<String> = health.get("node_status");
    let node_age: Option<i64> = health.get("node_age_seconds");
    let checked_at: String = health.get("checked_at");
    let redis_reachable = redis_reachable(redis_url).await;

    // A node is stale, and its Agent component unavailable, after two minutes.
    let node_stale = node_age.map(|seconds| seconds > 120).unwrap_or(true);
    let agent_status = if node_status.as_deref() == Some("healthy") && !node_stale {
        "healthy"
    } else if node_status.as_deref() == Some("unhealthy") || node_stale {
        "unavailable"
    } else {
        "unknown"
    };

    let components = json!([
        { "name": "api", "status": "healthy" },
        { "name": "postgres", "status": if db_ok { "healthy" } else { "unavailable" } },
        { "name": "redis", "status": if redis_reachable { "healthy" } else { "unavailable" } },
        { "name": "agent", "status": agent_status },
    ]);
    let all_healthy = components
        .as_array()
        .map(|items| {
            items
                .iter()
                .all(|item| item.get("status").and_then(Value::as_str) == Some("healthy"))
        })
        .unwrap_or(false);
    let instance_status = if all_healthy { "healthy" } else { "degraded" };

    let count = |key: &str| counts.get(key).and_then(Value::as_i64).unwrap_or(0);
    let operations = json!({
        "active_deployments": count("active_deployments"),
        "queued_jobs": count("queued_jobs"),
        "running_jobs": count("running_jobs"),
        "failed_jobs": count("failed_jobs"),
    });
    let deployments: Vec<Value> = recent
        .iter()
        .map(|row| {
            json!({
                "id": row.get::<_, String>("id"),
                "app_name": row.get::<_, String>("app_name"),
                "version": row.get::<_, i32>("version"),
                "status": row.get::<_, String>("status"),
                "build_status": row.get::<_, String>("build_status"),
                "created_at": row.get::<_, String>("created_at"),
            })
        })
        .collect();

    let payload = json!({
        "instance_status": instance_status,
        "checked_at": checked_at,
        "components": components,
        "telemetry": { "status": "unavailable" },
        "operations": operations,
        "recent_deployments": deployments,
    });

    let content = match serde_json::to_string(&payload) {
        Ok(content) => content,
        Err(error) => return failed(format!("platform_overview could not encode its result: {error}")),
    };
    let summary = format!(
        "{instance_status}; {} failed jobs, {} active deployments",
        operations["failed_jobs"], operations["active_deployments"]
    );

    ToolOutcome {
        content: crate::context::truncate(
            &content,
            max_chars,
            "\n…[tool output truncated]",
        ),
        ok: true,
        summary: Some(crate::context::truncate(&summary, 160, "…")),
        href: Some("/admin".to_string()),
        error: None,
        truncated: false,
        definitive: false,
    }
}

/// A PING over the internal network is enough to answer the Overview's Redis
/// component, and it avoids pulling a full Redis client into this process.
pub async fn redis_reachable(url: Option<&str>) -> bool {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    let Some(url) = url else { return false };
    let Some(address) = redis_address(url) else {
        return false;
    };
    let Ok(Ok(mut stream)) =
        tokio::time::timeout(std::time::Duration::from_secs(2), TcpStream::connect(address)).await
    else {
        return false;
    };
    let ping = tokio::time::timeout(
        std::time::Duration::from_secs(2),
        stream.write_all(b"*1\r\n$4\r\nPING\r\n"),
    )
    .await;
    if !matches!(ping, Ok(Ok(()))) {
        return false;
    }
    let mut buffer = [0u8; 7];
    match tokio::time::timeout(
        std::time::Duration::from_secs(2),
        stream.read(&mut buffer),
    )
    .await
    {
        Ok(Ok(read)) => buffer[..read].starts_with(b"+PONG"),
        _ => false,
    }
}

fn redis_address(url: &str) -> Option<String> {
    let rest = url.strip_prefix("redis://")?;
    let authority = rest.split('/').next()?.rsplit('@').next()?;
    if authority.is_empty() {
        return None;
    }
    Some(if authority.contains(':') {
        authority.to_string()
    } else {
        format!("{authority}:6379")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_redis_addresses_with_and_without_credentials() {
        assert_eq!(
            redis_address("redis://redis:6379").as_deref(),
            Some("redis:6379")
        );
        assert_eq!(
            redis_address("redis://:secret@redis:6379/0").as_deref(),
            Some("redis:6379")
        );
        assert_eq!(redis_address("redis://cache").as_deref(), Some("cache:6379"));
        assert_eq!(redis_address("http://redis:6379"), None);
    }
}
