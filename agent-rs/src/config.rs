//! Environment configuration for the Node Agent.
//!
//! Names and defaults match the Go agent. Every optional integration (Caddy,
//! Control Plane heartbeat, MinIO, shared database servers) is disabled when its
//! variables are absent, so a test or a partial rollout can run the API alone.

use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use crate::util::parse_address;

/// Heartbeat cadence. The Control Plane treats a node as unhealthy after three
/// missed beats.
pub const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);

/// Bounds the startup reconcile pass so a hung Docker daemon cannot block the
/// agent from serving.
pub const RECONCILE_TIMEOUT: Duration = Duration::from_secs(120);

/// How often the agent checks that no Service Volume grew past its limit.
pub const VOLUME_ENFORCE_INTERVAL: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
pub struct Config {
    /// Required. Every request and the heartbeat use it as a bearer token.
    pub token: String,
    pub address: SocketAddr,
    pub name: String,
    pub work_root: PathBuf,
    pub caddy_admin_url: String,
    /// Credential Caddy carries in the `ask` query string. Defaults to `token`.
    pub ask_token: String,
    /// Absent means "no heartbeat and no on-demand TLS registration".
    pub control_plane_url: Option<String>,
    pub probe_image: Option<String>,
    pub mysql_root_password: Option<String>,
    pub postgres_password: Option<String>,
    pub minio_root_user: Option<String>,
    pub minio_root_password: Option<String>,
    pub platform_domain: Option<String>,
    pub caddy_container_name: Option<String>,
    pub trivy_bin: Option<String>,
    pub clamav_bin: Option<String>,
    /// Enables the Docker-backed runtime and its maintenance loops. Off by
    /// default so the new agent can serve the read-only API beside the old one
    /// without touching containers, routes, or images.
    pub runtime_enabled: bool,
}

#[derive(Debug, thiserror::Error)]
#[error("AGENT_TOKEN is required")]
pub struct MissingToken;

impl Config {
    /// Reads the process environment. Returns `MissingToken` when `AGENT_TOKEN`
    /// is empty, which is the one variable the API cannot run without.
    pub fn from_env() -> Result<Self, MissingToken> {
        let token = env_value("AGENT_TOKEN").ok_or(MissingToken)?;

        let address = env::var("AGENT_ADDR")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .and_then(|value| parse_address(&value))
            .unwrap_or_else(|| SocketAddr::from(([0, 0, 0, 0], 8081)));

        let name = env::var("AGENT_NAME")
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "node-1".to_owned());

        let work_root = env::var("AGENT_WORK_DIR")
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| env::temp_dir().join("stealth-agent"));

        let caddy_admin_url = env::var("CADDY_ADMIN_URL")
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:2019".to_owned());

        let ask_token = env::var("AGENT_ASK_TOKEN")
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| token.clone());

        let control_plane_url =
            env_value("CONTROL_PLANE_URL").map(|value| value.trim_end_matches('/').to_owned());

        Ok(Self {
            token,
            address,
            name,
            work_root,
            caddy_admin_url,
            ask_token,
            control_plane_url,
            probe_image: env_value("AGENT_PROBE_IMAGE"),
            mysql_root_password: env_value("MYSQL_ROOT_PASSWORD"),
            postgres_password: env_value("PGDB_POSTGRES_PASSWORD"),
            minio_root_user: env_value("MINIO_ROOT_USER"),
            minio_root_password: env_value("MINIO_ROOT_PASSWORD"),
            platform_domain: env_value("PLATFORM_DOMAIN").map(|value| value.trim().to_owned()),
            caddy_container_name: env_value("CADDY_CONTAINER_NAME"),
            trivy_bin: env_value("TRIVY_BIN"),
            clamav_bin: env_value("CLAMSCAN_BIN"),
            runtime_enabled: env_flag("AGENT_RUNTIME_ENABLED"),
        })
    }
}

fn env_value(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn env_flag(key: &str) -> bool {
    matches!(
        env_value(key)
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "1" | "true" | "yes" | "on"
    )
}
