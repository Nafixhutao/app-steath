use laravel::db;
use laravel::time::Timestamp;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::models::Node;

/// The token the Agent presents. Only its SHA-256 hex digest is stored, so a
/// stolen database row cannot be replayed as an agent credential.
pub fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

/// The environment contract the Agent heartbeat uses: the Control Plane knows
/// the node name, the private base URL, and the shared token before the first
/// heartbeat creates the row.
pub struct AgentConfig {
    pub name: String,
    pub base_url: String,
    pub token: String,
}

pub fn config() -> Option<AgentConfig> {
    let token = env_value("AGENT_TOKEN")?;
    let base_url = env_value("AGENT_BASE_URL")?;
    let name = env_value("AGENT_NAME").unwrap_or_else(|| "node-1".to_owned());

    Some(AgentConfig {
        name,
        base_url: base_url.trim_end_matches('/').to_owned(),
        token,
    })
}

fn env_value(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

/// Resolves a heartbeat to the node name it belongs to. The configured token
/// bootstraps the first row; later heartbeats compare against every stored
/// hash so a rotated token still authenticates its own node.
pub async fn authenticate_token(token: &str) -> laravel::Result<Option<String>> {
    let provided = hash_token(token);
    let provided = provided.as_bytes();

    if let Some(config) = config()
        && constant_time_eq(hash_token(&config.token).as_bytes(), provided)
    {
        return Ok(Some(config.name));
    }

    let rows = db::query!(r#"SELECT "name", "tokenHash" FROM "node""#)
        .select_as::<NodeTokenRow>()
        .await?;
    for row in rows {
        if constant_time_eq(row.token_hash.as_bytes(), provided) {
            return Ok(Some(row.name));
        }
    }

    Ok(None)
}

/// Records a heartbeat, creating the row on first contact. Capacity is replaced
/// every time, so the dashboard always shows the latest report.
pub async fn record_heartbeat(config: &AgentConfig, name: &str, capacity: Value) -> laravel::Result<NodeSummary> {
    let base_url = &config.base_url;
    let token_hash = hash_token(&config.token);

    db::query!(
        r#"INSERT INTO "node"
             ("id", "name", "baseUrl", "tokenHash", "status", "lastSeenAt", "capacity")
           VALUES (gen_random_uuid()::text, {name}, {base_url}, {token_hash},
                   'healthy', now(), {capacity}::jsonb)
           ON CONFLICT ("name") DO UPDATE
             SET "baseUrl" = EXCLUDED."baseUrl",
                 "tokenHash" = EXCLUDED."tokenHash",
                 "status" = 'healthy',
                 "lastSeenAt" = now(),
                 "capacity" = EXCLUDED."capacity"
           RETURNING "id", "name", "status", "lastSeenAt", "capacity""#
    )
    .insert_returning_as::<NodeSummary>()
    .await?
    .ok_or_else(|| laravel::Error::msg("heartbeat was not recorded"))
}

#[derive(laravel::db::FromRow)]
struct NodeTokenRow {
    name: String,
    #[db(rename = "tokenHash")]
    token_hash: String,
}

#[derive(laravel::db::FromRow)]
pub struct NodeSummary {
    pub id: String,
    pub name: String,
    pub status: String,
    #[db(rename = "lastSeenAt")]
    pub last_seen_at: Option<Timestamp>,
    pub capacity: Value,
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }

    left.iter()
        .zip(right)
        .fold(0u8, |difference, (left, right)| difference | (left ^ right))
        == 0
}

/// The single node that reports in. The preview and production topologies run
/// one Node Agent, so this is deliberately not a scheduler.
pub async fn primary() -> laravel::Result<Option<Node>> {
    Node::query().order_by(Node::created_at).first().await
}

/// The base URL for the Agent HTTP API. `AGENT_BASE_URL` wins so a worker can
/// reach a node the dashboard cannot; otherwise the node's recorded address is
/// used.
pub fn base_url(node: &Node) -> String {
    std::env::var("AGENT_BASE_URL")
        .ok()
        .map(|url| url.trim_end_matches('/').to_owned())
        .filter(|url| !url.is_empty())
        .unwrap_or_else(|| node.base_url.trim_end_matches('/').to_owned())
}

/// The shared Agent token. The database only stores its hash.
pub fn token() -> String {
    std::env::var("AGENT_TOKEN").unwrap_or_default()
}

/// A node whose heartbeat is recent enough to receive work. Three missed beats
/// at the Agent's 30-second cadence means the node is gone.
pub async fn healthy() -> laravel::Result<Option<Node>> {
    db::query!(
        r#"SELECT * FROM "node"
           WHERE "status" = 'healthy'
             AND "lastSeenAt" IS NOT NULL
             AND "lastSeenAt" > now() - interval '90 seconds'
           ORDER BY "createdAt"
           LIMIT 1"#
    )
    .select_one_as::<Node>()
    .await
}

/// Blocks a Deployment when no node is healthy, so a Build never sits queued
/// forever with no explanation.
pub async fn require_healthy() -> laravel::Result<Node> {
    match healthy().await? {
        Some(node) => Ok(node),
        None => laravel::abort!(409, "The Node Agent is unavailable, so new Deployments are blocked."),
    }
}
