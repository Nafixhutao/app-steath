//! The runtime boundary the HTTP API depends on.
//!
//! `manager` will implement this trait with the Docker CLI. Keeping the API
//! behind the trait is what let the Go agent test handlers with a fake runtime,
//! and it keeps a partial rollout serving while the implementation lands.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use tokio::io::AsyncRead;
use tokio::sync::mpsc;

pub mod backups;
pub mod caddy;
pub mod cleanup;
pub mod databases;
pub mod docker;
pub mod hostnames;
pub mod manager;
pub mod proxies;
pub mod restores;
pub mod storage;
pub mod usage;

pub use manager::Manager;

pub const MAX_VOLUME_SIZE_MB: i32 = 1024;
pub const MAX_DATABASE_STORAGE_MB: i32 = 1024;
pub const MAX_STORAGE_QUOTA_MB: i32 = 1024;
pub const DATABASE_ENGINE_POSTGRES: &str = "postgres";
pub const DATABASE_ENGINE_MYSQL: &str = "mysql";
pub const BACKUP_TARGET_DATABASE: &str = "database";
pub const BACKUP_TARGET_VOLUME: &str = "volume";
pub const BACKUP_TARGET_PLATFORM: &str = "platform";

#[derive(Debug, Clone)]
pub struct VolumeMount {
    pub name: String,
    pub mount_path: String,
    pub size_mb: i32,
}

#[derive(Debug, Clone)]
pub struct DeployRequest {
    pub deployment_id: String,
    pub service_id: String,
    pub project_id: String,
    pub organization_id: String,
    pub hostname: String,
    pub image_ref: String,
    pub container_port: i32,
    pub health_path: String,
    pub cpu_limit: f64,
    pub memory_limit_mb: i64,
    pub environment: HashMap<String, String>,
    pub volume: Option<VolumeMount>,
}

#[derive(Debug, Clone, Default)]
pub struct DeployResult {
    pub deployment_id: String,
    pub service_id: String,
    pub status: String,
    pub container_id: String,
    pub hostname: String,
    pub error: String,
}

#[derive(Debug, Clone)]
pub struct VolumeRequest {
    pub name: String,
    pub service_id: String,
    pub project_id: String,
    pub organization_id: String,
    pub deployment_id: String,
    pub size_mb: i32,
}

#[derive(Debug, Clone, Default)]
pub struct VolumeState {
    pub name: String,
    pub size_mb: i32,
    pub usage_mb: i64,
    pub exists: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ServiceState {
    pub service_id: String,
    pub status: String,
    pub container_id: String,
    pub deployment_id: String,
    pub hostname: String,
    pub restart_count: i64,
}

#[derive(Debug, Clone)]
pub struct AbortRequest {
    pub deployment_id: String,
    pub service_id: String,
    pub image_ref: String,
}

#[derive(Debug, Clone, Default)]
pub struct AbortResult {
    pub deployment_id: String,
    pub service_id: String,
    pub containers_removed: i64,
    pub image_removed: bool,
}

#[derive(Debug, Clone)]
pub struct DatabaseRequest {
    pub database_id: String,
    pub project_id: String,
    pub organization_id: String,
    pub engine: String,
    pub php_my_admin_hostname: String,
    pub database_name: String,
    pub username: String,
    pub password: String,
    pub storage_limit_mb: i32,
}

#[derive(Debug, Clone)]
pub struct DatabasePasswordRequest {
    pub database_id: String,
    pub engine: String,
    pub password: String,
}

#[derive(Debug, Clone, Default)]
pub struct DatabaseState {
    pub database_id: String,
    pub engine: String,
    pub status: String,
    pub storage_limit_mb: i32,
    pub usage_mb: i64,
    pub healthy: bool,
    pub container_id: String,
    pub hostname: String,
    pub php_my_admin_ready: bool,
    pub over_quota: bool,
}

#[derive(Debug, Clone)]
pub struct DatabaseProxyRequest {
    pub database_id: String,
    pub project_id: String,
    pub allowlist: Vec<String>,
    pub port: i32,
}

#[derive(Debug, Clone, Default)]
pub struct DatabaseProxyState {
    pub database_id: String,
    pub enabled: bool,
    pub allowlist: Vec<String>,
    pub port: i32,
}

#[derive(Debug, Clone)]
pub struct StorageBucketRequest {
    pub bucket_name: String,
    pub access_key: String,
    pub secret_key: String,
    pub public: bool,
    pub quota_mb: i32,
}

#[derive(Debug, Clone, Default)]
pub struct StorageBucketState {
    pub status: String,
    pub healthy: bool,
    pub public: bool,
    pub usage_mb: i64,
    pub quota_mb: i32,
}

#[derive(Debug, Clone, Default)]
pub struct StorageBucketRemoval {
    pub bucket_id: String,
    pub removed: bool,
}

#[derive(Debug, Clone)]
pub struct BackupRequest {
    pub backup_id: String,
    pub target_type: String,
    pub target_id: String,
    pub container_name: String,
    pub database_name: String,
    pub username: String,
}

#[derive(Debug, Clone, Default)]
pub struct BackupArtifact {
    pub backup_id: String,
    pub size_bytes: i64,
}

#[derive(Debug, Clone)]
pub struct RestoreRequest {
    pub restore_id: String,
    pub target_type: String,
    pub target_id: String,
}

#[derive(Debug, Clone)]
pub struct ServiceHostnameState {
    pub service_id: String,
    pub hostname: String,
    pub routed: bool,
}

#[derive(Debug, Clone)]
pub struct ServiceUsage {
    pub service_id: String,
    pub cpu_usage: f64,
    pub memory_usage_mb: i64,
    pub volume_usage_mb: i64,
}

#[derive(Debug, Clone)]
pub struct DatabaseUsage {
    pub database_name: String,
    pub usage_mb: i64,
}

#[derive(Debug, Clone)]
pub struct UsageReport {
    pub captured_at: String,
    pub services: Vec<ServiceUsage>,
    pub databases: Vec<DatabaseUsage>,
}

#[derive(Debug, Clone)]
pub struct LogLine {
    pub timestamp: String,
    pub message: String,
}

#[derive(Debug, Clone, thiserror::Error)]
pub enum RuntimeError {
    #[error("unknown service")]
    UnknownService,
    #[error("service is suspended")]
    ServiceSuspended,
    #[error("{0}")]
    InvalidDeploy(String),
    #[error("{0}")]
    InvalidVolume(String),
    #[error("{0}")]
    InvalidDatabase(String),
    #[error("unknown database")]
    UnknownDatabase,
    #[error("{0}")]
    InvalidDatabaseProxy(String),
    #[error("the public database proxy is not available")]
    DatabaseProxyDisabled,
    #[error("{0}")]
    InvalidStorageBucket(String),
    #[error("unknown storage bucket")]
    UnknownStorageBucket,
    #[error("{0}")]
    InvalidBackup(String),
    #[error("unknown backup")]
    UnknownBackup,
    #[error("{0}")]
    InvalidRestore(String),
    #[error("restore target not found")]
    RestoreTargetNotFound,
    #[error("invalid hostname")]
    InvalidHostname,
    #[error("service not running")]
    ServiceNotRunning,
    #[error("the runtime is not configured")]
    Unavailable,
    #[error("{0}")]
    Other(String),
}

pub type RuntimeResult<T> = Result<T, RuntimeError>;

#[async_trait]
pub trait Runtime: Send + Sync {
    async fn deploy(&self, request: DeployRequest) -> RuntimeResult<DeployResult>;
    async fn stop(&self, service_id: &str) -> RuntimeResult<ServiceState>;
    async fn suspend(&self, service_id: &str) -> RuntimeResult<ServiceState>;
    async fn unsuspend(&self, service_id: &str, restore: bool) -> RuntimeResult<()>;
    async fn start(&self, service_id: &str) -> RuntimeResult<ServiceState>;
    async fn restart(&self, service_id: &str) -> RuntimeResult<ServiceState>;
    async fn remove(&self, service_id: &str) -> RuntimeResult<ServiceState>;
    async fn state(&self, service_id: &str) -> RuntimeResult<ServiceState>;
    async fn abort(&self, request: AbortRequest) -> RuntimeResult<AbortResult>;

    async fn ensure_volume(&self, request: VolumeRequest) -> RuntimeResult<VolumeState>;
    async fn get_volume(&self, name: &str, size_mb: i32) -> RuntimeResult<VolumeState>;
    async fn remove_volume(&self, name: &str) -> RuntimeResult<bool>;

    async fn ensure_database(&self, request: DatabaseRequest) -> RuntimeResult<DatabaseState>;
    async fn get_database(&self, id: &str, storage_limit_mb: i32) -> RuntimeResult<DatabaseState>;
    async fn remove_database(&self, id: &str) -> RuntimeResult<bool>;
    async fn rotate_database_password(
        &self,
        request: DatabasePasswordRequest,
    ) -> RuntimeResult<DatabaseState>;
    async fn ensure_database_proxy(
        &self,
        request: DatabaseProxyRequest,
    ) -> RuntimeResult<DatabaseProxyState>;
    async fn get_database_proxy(&self, id: &str) -> RuntimeResult<DatabaseProxyState>;
    async fn remove_database_proxy(&self, id: &str) -> RuntimeResult<bool>;

    async fn provision_storage_bucket(
        &self,
        request: StorageBucketRequest,
    ) -> RuntimeResult<StorageBucketState>;
    async fn get_storage_bucket(
        &self,
        id: &str,
        quota_mb: i32,
    ) -> RuntimeResult<StorageBucketState>;
    async fn remove_storage_bucket(&self, id: &str) -> RuntimeResult<StorageBucketRemoval>;

    async fn backup(&self, request: BackupRequest) -> RuntimeResult<BackupArtifact>;
    fn backup_content(&self, id: &str) -> RuntimeResult<(PathBuf, i64)>;
    fn remove_backup(&self, id: &str) -> RuntimeResult<bool>;
    async fn restore(
        &self,
        request: RestoreRequest,
        body: Box<dyn AsyncRead + Send + Unpin>,
    ) -> RuntimeResult<crate::api::contract::RestoreResult>;

    async fn add_hostname(
        &self,
        service_id: &str,
        hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState>;
    async fn remove_hostname(
        &self,
        service_id: &str,
        hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState>;

    async fn usage(&self) -> RuntimeResult<UsageReport>;
    async fn logs(
        &self,
        service_id: &str,
        tail: usize,
    ) -> RuntimeResult<mpsc::UnboundedReceiver<LogLine>>;
}

/// The stand-in used until the Docker-backed manager is wired. Every operation
/// reports `runtime_unavailable`, which is the same answer the Go agent gives
/// when it has no runtime configured.
#[derive(Debug, Default)]
pub struct Unavailable;

#[async_trait]
impl Runtime for Unavailable {
    async fn deploy(&self, _request: DeployRequest) -> RuntimeResult<DeployResult> {
        Err(RuntimeError::Unavailable)
    }

    async fn stop(&self, _service_id: &str) -> RuntimeResult<ServiceState> {
        Err(RuntimeError::Unavailable)
    }

    async fn suspend(&self, _service_id: &str) -> RuntimeResult<ServiceState> {
        Err(RuntimeError::Unavailable)
    }

    async fn unsuspend(&self, _service_id: &str, _restore: bool) -> RuntimeResult<()> {
        Err(RuntimeError::Unavailable)
    }

    async fn start(&self, _service_id: &str) -> RuntimeResult<ServiceState> {
        Err(RuntimeError::Unavailable)
    }

    async fn restart(&self, _service_id: &str) -> RuntimeResult<ServiceState> {
        Err(RuntimeError::Unavailable)
    }

    async fn remove(&self, _service_id: &str) -> RuntimeResult<ServiceState> {
        Err(RuntimeError::Unavailable)
    }

    async fn state(&self, _service_id: &str) -> RuntimeResult<ServiceState> {
        Err(RuntimeError::Unavailable)
    }

    async fn abort(&self, _request: AbortRequest) -> RuntimeResult<AbortResult> {
        Err(RuntimeError::Unavailable)
    }

    async fn ensure_volume(&self, _request: VolumeRequest) -> RuntimeResult<VolumeState> {
        Err(RuntimeError::Unavailable)
    }

    async fn get_volume(&self, _name: &str, _size_mb: i32) -> RuntimeResult<VolumeState> {
        Err(RuntimeError::Unavailable)
    }

    async fn remove_volume(&self, _name: &str) -> RuntimeResult<bool> {
        Err(RuntimeError::Unavailable)
    }

    async fn ensure_database(&self, _request: DatabaseRequest) -> RuntimeResult<DatabaseState> {
        Err(RuntimeError::Unavailable)
    }

    async fn get_database(
        &self,
        _id: &str,
        _storage_limit_mb: i32,
    ) -> RuntimeResult<DatabaseState> {
        Err(RuntimeError::Unavailable)
    }

    async fn remove_database(&self, _id: &str) -> RuntimeResult<bool> {
        Err(RuntimeError::Unavailable)
    }

    async fn rotate_database_password(
        &self,
        _request: DatabasePasswordRequest,
    ) -> RuntimeResult<DatabaseState> {
        Err(RuntimeError::Unavailable)
    }

    async fn ensure_database_proxy(
        &self,
        _request: DatabaseProxyRequest,
    ) -> RuntimeResult<DatabaseProxyState> {
        Err(RuntimeError::Unavailable)
    }

    async fn get_database_proxy(&self, _id: &str) -> RuntimeResult<DatabaseProxyState> {
        Err(RuntimeError::Unavailable)
    }

    async fn remove_database_proxy(&self, _id: &str) -> RuntimeResult<bool> {
        Err(RuntimeError::Unavailable)
    }

    async fn provision_storage_bucket(
        &self,
        _request: StorageBucketRequest,
    ) -> RuntimeResult<StorageBucketState> {
        Err(RuntimeError::Unavailable)
    }

    async fn get_storage_bucket(
        &self,
        _id: &str,
        _quota_mb: i32,
    ) -> RuntimeResult<StorageBucketState> {
        Err(RuntimeError::Unavailable)
    }

    async fn remove_storage_bucket(&self, _id: &str) -> RuntimeResult<StorageBucketRemoval> {
        Err(RuntimeError::Unavailable)
    }

    async fn backup(&self, _request: BackupRequest) -> RuntimeResult<BackupArtifact> {
        Err(RuntimeError::Unavailable)
    }

    fn backup_content(&self, _id: &str) -> RuntimeResult<(PathBuf, i64)> {
        Err(RuntimeError::Unavailable)
    }

    fn remove_backup(&self, _id: &str) -> RuntimeResult<bool> {
        Err(RuntimeError::Unavailable)
    }

    async fn restore(
        &self,
        _request: RestoreRequest,
        _body: Box<dyn AsyncRead + Send + Unpin>,
    ) -> RuntimeResult<crate::api::contract::RestoreResult> {
        Err(RuntimeError::Unavailable)
    }

    async fn add_hostname(
        &self,
        _service_id: &str,
        _hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState> {
        Err(RuntimeError::Unavailable)
    }

    async fn remove_hostname(
        &self,
        _service_id: &str,
        _hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState> {
        Err(RuntimeError::Unavailable)
    }

    async fn usage(&self) -> RuntimeResult<UsageReport> {
        Err(RuntimeError::Unavailable)
    }

    async fn logs(
        &self,
        _service_id: &str,
        _tail: usize,
    ) -> RuntimeResult<mpsc::UnboundedReceiver<LogLine>> {
        Err(RuntimeError::Unavailable)
    }
}

/// Shared handle used by the HTTP state.
pub type SharedRuntime = Arc<dyn Runtime>;

/// Turns an identifier into something Docker accepts in a container, network, or
/// alias name.
pub(crate) fn sanitize_id(value: &str) -> String {
    value
        .chars()
        .map(|char| {
            if char.is_ascii_alphanumeric() {
                char
            } else {
                '-'
            }
        })
        .collect()
}

/// `host:port`, the shape Caddy dials.
pub(crate) fn upstream(host: &str, port: i32) -> String {
    format!("{host}:{port}")
}

/// Renders a duration in the hour unit `docker logs --since` accepts.
pub(crate) fn format_age(age: Duration) -> String {
    let hours = (age.as_secs() / 3600).max(1);
    format!("{hours}h")
}

/// Derives a stable temporary Database name from the artifact file name, which
/// the Control Plane sets to the Restore id.
pub(crate) fn restore_temp_database_name(src_path: &Path) -> String {
    let base = src_path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or_default();
    let mut name = format!("stealth_restore_{}", sanitize_id(base).replace('-', "_"));
    if name.len() > 63 {
        name.truncate(63);
    }

    name
}

pub(crate) fn restore_staging_name(src_path: &Path) -> String {
    let base = src_path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or_default();

    format!(".stealth-restore-{}", sanitize_id(base))
}
