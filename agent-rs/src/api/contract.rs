//! The JSON models of `contracts/agent.openapi.yaml`.
//!
//! Enum-valued fields stay `String` on purpose: the contract defines them as
//! open strings and the Control Plane compares the exact values the Go agent
//! always sent. Optional fields are omitted, never sent as `null`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorBody {
    pub error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub status: String,
    pub docker_version: String,
    pub buildkit_available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_count: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memory_mb: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupArtifact {
    pub backup_id: String,
    pub size_bytes: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRemoval {
    pub backup_id: String,
    pub removed: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BackupRequest {
    pub backup_id: String,
    #[serde(default)]
    pub container_name: Option<String>,
    #[serde(default)]
    pub database_name: Option<String>,
    #[serde(default)]
    pub target_id: Option<String>,
    pub target_type: String,
    #[serde(default)]
    pub username: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub build_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_ref: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildLogEvent {
    pub message: String,
    pub sequence: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildRequest {
    pub branch: String,
    pub build_id: String,
    #[serde(default)]
    pub commit_sha: Option<String>,
    #[serde(default)]
    pub container_port: Option<i32>,
    pub dockerfile_path: String,
    pub image_tag: String,
    pub repo_url: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CancelDeploymentRequest {
    #[serde(default)]
    pub image_ref: Option<String>,
    pub service_id: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DatabasePasswordRequest {
    #[serde(default)]
    pub engine: Option<String>,
    pub password: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseProxyRemoval {
    pub database_id: String,
    pub removed: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DatabaseProxyRequest {
    pub allowlist: Vec<String>,
    pub database_id: String,
    #[serde(default)]
    pub port: Option<i32>,
    pub project_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseProxyState {
    pub allowlist: Vec<String>,
    pub database_id: String,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRemoval {
    pub database_id: String,
    pub removed: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DatabaseRequest {
    pub database_id: String,
    pub database_name: String,
    #[serde(default)]
    pub engine: Option<String>,
    pub organization_id: String,
    pub password: String,
    #[serde(default)]
    pub php_my_admin_hostname: Option<String>,
    pub project_id: String,
    pub storage_limit_mb: i32,
    pub username: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseState {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_id: Option<String>,
    pub database_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
    pub healthy: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    pub over_quota: bool,
    pub php_my_admin_ready: bool,
    pub status: String,
    pub storage_limit_mb: i32,
    pub usage_mb: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseUsage {
    pub database_name: String,
    pub usage_mb: i64,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DeployRequest {
    pub container_port: i32,
    pub cpu_limit: f32,
    pub deployment_id: String,
    #[serde(default)]
    pub environment_variables: Option<Vec<EnvironmentVariable>>,
    #[serde(default)]
    pub health_path: Option<String>,
    pub hostname: String,
    pub image_ref: String,
    pub memory_limit_mb: i64,
    pub organization_id: String,
    pub project_id: String,
    pub service_id: String,
    #[serde(default)]
    pub volume: Option<VolumeMountRequest>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EnvironmentVariable {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Deployment {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_id: Option<String>,
    pub deployment_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    pub service_id: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentAbort {
    pub build_cancelled: bool,
    pub containers_removed: i64,
    pub deployment_id: String,
    pub image_removed: bool,
    pub service_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub restore_id: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeLogEvent {
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFinding {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Map<String, Value>>,
    pub scanner: String,
    pub severity: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub deployment_id: String,
    pub findings: Vec<ScanFinding>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ScanRequest {
    pub deployment_id: String,
    pub image_ref: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceHostnameState {
    pub hostname: String,
    pub routed: bool,
    pub service_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceState {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deployment_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart_count: Option<i64>,
    pub service_id: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceUsage {
    pub cpu_usage: f32,
    pub memory_usage_mb: i64,
    pub service_id: String,
    pub volume_usage_mb: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBucketRemoval {
    pub bucket_id: String,
    pub removed: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StorageBucketRequest {
    pub access_key: String,
    pub bucket_name: String,
    pub public: bool,
    pub quota_mb: i32,
    pub secret_key: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBucketState {
    pub healthy: bool,
    pub public: bool,
    pub quota_mb: i32,
    pub status: String,
    pub usage_mb: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    pub captured_at: String,
    pub databases: Vec<DatabaseUsage>,
    pub services: Vec<ServiceUsage>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    pub exists: bool,
    pub name: String,
    pub size_mb: i32,
    pub usage_mb: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VolumeMountRequest {
    pub mount_path: String,
    pub name: String,
    pub size_mb: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRemoval {
    pub name: String,
    pub removed: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VolumeRequest {
    #[serde(default)]
    pub deployment_id: Option<String>,
    pub organization_id: String,
    pub project_id: String,
    pub service_id: String,
    pub size_mb: i32,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StreamBuildLogsQuery {
    #[serde(default)]
    pub after: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GetDatabaseQuery {
    #[serde(default)]
    pub storage_limit_mb: Option<i32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreBackupQuery {
    pub target_type: String,
    pub target_id: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StreamServiceLogsQuery {
    #[serde(default)]
    pub tail: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UnsuspendServiceRequest {
    #[serde(default)]
    pub restore: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GetStorageBucketQuery {
    #[serde(default)]
    pub quota_mb: Option<i32>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GetVolumeQuery {
    #[serde(default)]
    pub size_mb: Option<i32>,
}
