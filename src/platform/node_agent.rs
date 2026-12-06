use laravel::http::client::{self, PendingRequest};
use laravel::prelude::*;
use laravel::stream::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use crate::models::Node;
use crate::platform::nodes;

/// What the Control Plane learned from the node. `Refused` and `Unreachable`
/// are kept apart because the caller records the reason differently.
pub enum Reply<T> {
    Accepted(T),
    Refused(u16),
    Unreachable,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildRequest {
    pub build_id: String,
    pub repo_url: String,
    pub branch: String,
    pub dockerfile_path: String,
    pub image_tag: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_port: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub build_id: String,
    pub status: String,
    pub image_ref: Option<String>,
    pub commit_sha: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentVariable {
    pub name: String,
    pub value: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployRequest {
    pub deployment_id: String,
    pub service_id: String,
    pub project_id: String,
    pub organization_id: String,
    pub hostname: String,
    pub image_ref: String,
    pub container_port: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub health_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_limit: Option<f64>,
    pub memory_limit_mb: i32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub environment_variables: Vec<EnvironmentVariable>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volume: Option<DeployVolume>,
}

/// The Volume a Deployment mounts. The agent creates and labels it on the first
/// Deployment that asks for it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployVolume {
    pub name: String,
    pub mount_path: String,
    pub size_mb: i32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentResult {
    pub deployment_id: String,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelRequest {
    pub service_id: String,
    pub image_ref: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentAbort {
    pub deployment_id: String,
    pub service_id: String,
    pub build_cancelled: bool,
    pub containers_removed: i32,
    pub image_removed: bool,
}

fn request(node: &Node) -> PendingRequest {
    client::base_url(nodes::base_url(node))
        .token(nodes::token())
        .accept_json()
        .timeout(60.seconds())
}

async fn send<T: serde::de::DeserializeOwned>(request: PendingRequest) -> Reply<T> {
    match request.await {
        Ok(response) if response.successful() => match response.json::<T>() {
            Ok(value) => Reply::Accepted(value),
            Err(_) => Reply::Refused(response.status().as_u16()),
        },
        Ok(response) => Reply::Refused(response.status().as_u16()),
        Err(_) => Reply::Unreachable,
    }
}

/// Asks the node to clone the repository and build the image.
pub async fn start_build(node: &Node, input: &BuildRequest) -> Reply<Build> {
    send(request(node).post("/v1/builds").json(input)).await
}

/// Reads the current Build state; the worker polls this until the build ends.
pub async fn read_build(node: &Node, build_id: &str) -> Reply<Build> {
    send(
        request(node)
            .get("/v1/builds/{buildId}")
            .url_parameters([("buildId", build_id)]),
    )
    .await
}

/// Cancels an active Build on the Node Agent without deleting service containers.
pub async fn cancel_build(node: &Node, build_id: &str) -> Reply<Build> {
    send(
        request(node)
            .delete("/v1/builds/{buildId}")
            .url_parameters([("buildId", build_id)]),
    )
    .await
}

/// One kernel sample of the node's own resource usage, as the Agent reports it.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostSample {
    pub captured_at: String,
    pub cpu_percent: f64,
    pub memory_used_mb: i64,
    pub memory_total_mb: i64,
    pub storage_used_mb: i64,
    pub storage_total_mb: i64,
}

/// The Agent's latest host sample. Only `current` is read; the rest of the
/// snapshot is ignored, so the signed cache stays small.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostMetrics {
    pub current: HostSample,
}

/// Asks the Agent for the node's own CPU, memory, and disk sample.
pub async fn read_host_metrics(node: &Node) -> Reply<HostMetrics> {
    send(request(node).get("/v1/host-metrics")).await
}

/// Starts the built image and waits until it serves traffic. The node answers
/// only after the container passes its health check.
pub async fn deploy(node: &Node, input: &DeployRequest) -> Reply<DeploymentResult> {
    send(request(node).post("/v1/deployments").timeout(5.minutes()).json(input)).await
}

/// Stops a Build and removes whatever the attempt produced.
pub async fn cancel_deployment(node: &Node, deployment_id: &str, input: &CancelRequest) -> Reply<DeploymentAbort> {
    send(
        request(node)
            .post("/v1/deployments/{deploymentId}/cancel")
            .url_parameters([("deploymentId", deployment_id)])
            .json(input),
    )
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRequest {
    pub database_id: String,
    pub project_id: String,
    pub organization_id: String,
    pub engine: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub php_my_admin_hostname: Option<String>,
    pub database_name: String,
    pub username: String,
    pub password: String,
    pub storage_limit_mb: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabasePasswordRequest {
    pub engine: String,
    pub password: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseState {
    pub database_id: String,
    pub status: String,
    pub storage_limit_mb: i32,
    pub usage_mb: i64,
    pub healthy: bool,
    #[serde(default)]
    pub over_quota: bool,
    #[serde(default)]
    pub php_my_admin_ready: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRemoval {
    pub database_id: String,
    pub removed: bool,
}

/// Creates or starts the Project Database container, idempotently.
pub async fn ensure_database(node: &Node, input: &DatabaseRequest) -> Reply<DatabaseState> {
    send(
        request(node)
            .put("/v1/databases/{databaseId}")
            .url_parameters([("databaseId", input.database_id.as_str())])
            .json(input),
    )
    .await
}

/// Reads health and storage usage; a 404 means the node has no such Database.
pub async fn read_database(node: &Node, database_id: &str, storage_limit_mb: i32) -> Reply<DatabaseState> {
    send(
        request(node)
            .get("/v1/databases/{databaseId}")
            .url_parameters([("databaseId", database_id)])
            .query([("storageLimitMb", storage_limit_mb.to_string())]),
    )
    .await
}

/// Removes the container and its Volume; calling it twice is safe.
pub async fn remove_database(node: &Node, database_id: &str) -> Reply<DatabaseRemoval> {
    send(
        request(node)
            .delete("/v1/databases/{databaseId}")
            .url_parameters([("databaseId", database_id)]),
    )
    .await
}

/// Changes the role password inside the running cluster.
pub async fn rotate_database_password(
    node: &Node,
    database_id: &str,
    input: &DatabasePasswordRequest,
) -> Reply<DatabaseState> {
    send(
        request(node)
            .post("/v1/databases/{databaseId}/rotate")
            .url_parameters([("databaseId", database_id)])
            .json(input),
    )
    .await
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostnameState {
    pub service_id: String,
    pub hostname: String,
    pub routed: bool,
}

/// Points a verified Custom Domain at a running Service.
pub async fn route_hostname(node: &Node, service_id: &str, hostname: &str) -> Reply<HostnameState> {
    send(
        request(node)
            .put("/v1/services/{serviceId}/hostnames/{hostname}")
            .url_parameters([("serviceId", service_id), ("hostname", hostname)]),
    )
    .await
}

/// Removes a Custom Domain route. An unknown hostname answers `routed: false`.
pub async fn remove_hostname(node: &Node, service_id: &str, hostname: &str) -> Reply<HostnameState> {
    send(
        request(node)
            .delete("/v1/services/{serviceId}/hostnames/{hostname}")
            .url_parameters([("serviceId", service_id), ("hostname", hostname)]),
    )
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBucketRequest {
    pub bucket_name: String,
    pub access_key: String,
    pub secret_key: String,
    pub public: bool,
    pub quota_mb: i32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBucketState {
    pub status: String,
    pub healthy: bool,
    pub public: bool,
    pub usage_mb: i64,
    pub quota_mb: i32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBucketRemoval {
    pub bucket_id: String,
    pub removed: bool,
}

/// Creates the physical bucket, its IAM user, and its policy, idempotently.
pub async fn ensure_storage_bucket(
    node: &Node,
    bucket_name: &str,
    input: &StorageBucketRequest,
) -> Reply<StorageBucketState> {
    send(
        request(node)
            .put("/v1/storage/buckets/{bucketId}")
            .url_parameters([("bucketId", bucket_name)])
            .json(input),
    )
    .await
}

pub async fn read_storage_bucket(node: &Node, bucket_name: &str, quota_mb: i32) -> Reply<StorageBucketState> {
    send(
        request(node)
            .get("/v1/storage/buckets/{bucketId}")
            .url_parameters([("bucketId", bucket_name)])
            .query([("quotaMb", quota_mb.to_string())]),
    )
    .await
}

pub async fn remove_storage_bucket(node: &Node, bucket_name: &str) -> Reply<StorageBucketRemoval> {
    send(
        request(node)
            .delete("/v1/storage/buckets/{bucketId}")
            .url_parameters([("bucketId", bucket_name)]),
    )
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRequest {
    pub service_id: String,
    pub project_id: String,
    pub organization_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deployment_id: Option<String>,
    pub size_mb: i32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeState {
    pub name: String,
    pub size_mb: i32,
    pub usage_mb: i64,
    pub exists: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRemoval {
    pub name: String,
    pub removed: bool,
}

/// Reads a Volume's size and usage. A Volume the node does not have answers 404.
pub async fn read_volume(node: &Node, name: &str, size_mb: i32) -> Reply<VolumeState> {
    send(
        request(node)
            .get("/v1/volumes/{name}")
            .url_parameters([("name", name)])
            .query([("sizeMb", size_mb.to_string())]),
    )
    .await
}

/// Removes a Volume and its data. A Volume still mounted answers 409.
pub async fn remove_volume(node: &Node, name: &str) -> Reply<VolumeRemoval> {
    send(
        request(node)
            .delete("/v1/volumes/{name}")
            .url_parameters([("name", name)]),
    )
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRequest {
    pub backup_id: String,
    pub target_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub database_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupArtifact {
    pub backup_id: String,
    pub size_bytes: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRemoval {
    pub backup_id: String,
    pub removed: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub restore_id: String,
    pub status: String,
}

/// Raw bytes a Backup download returns. Kept apart from [`Reply`] because the
/// body is an artifact, not JSON.
pub enum ByteReply {
    Accepted(Vec<u8>),
    Refused(u16),
    Unreachable,
}

/// Result of streaming a Backup artifact directly to a file on disk.
pub enum DownloadFileOutcome {
    Saved { size_bytes: i64, sha256_hex: String },
    Refused(u16),
    Unreachable,
    Io(String),
}

/// Asks the node to produce the artifact and stage it in its work directory.
pub async fn create_backup(node: &Node, input: &BackupRequest) -> Reply<BackupArtifact> {
    send(request(node).post("/v1/backups").timeout(30.minutes()).json(input)).await
}

/// Streams the staged artifact straight into `dest` so the worker never holds a
/// whole dump or tarball in memory.
pub async fn download_backup_to_file(node: &Node, backup_id: &str, dest: &std::path::Path) -> DownloadFileOutcome {
    let response = match request(node)
        .get("/v1/backups/{backupId}/content")
        .url_parameters([("backupId", backup_id)])
        .timeout(30.minutes())
        .stream()
        .await
    {
        Ok(response) => response,
        Err(_) => return DownloadFileOutcome::Unreachable,
    };

    if !response.successful() {
        return DownloadFileOutcome::Refused(response.status().as_u16());
    }

    if let Some(parent) = dest.parent()
        && let Err(error) = tokio::fs::create_dir_all(parent).await
    {
        return DownloadFileOutcome::Io(error.to_string());
    }

    let mut file = match tokio::fs::File::create(dest).await {
        Ok(file) => file,
        Err(error) => return DownloadFileOutcome::Io(error.to_string()),
    };

    let mut hasher = Sha256::new();
    let mut size_bytes: i64 = 0;
    let mut chunks = response.chunks();

    while let Some(chunk) = chunks.next().await {
        let Ok(chunk) = chunk else {
            let _ = tokio::fs::remove_file(dest).await;
            return DownloadFileOutcome::Unreachable;
        };
        hasher.update(&chunk);
        size_bytes += chunk.len() as i64;
        if let Err(error) = file.write_all(&chunk).await {
            let _ = tokio::fs::remove_file(dest).await;
            return DownloadFileOutcome::Io(error.to_string());
        }
    }

    if let Err(error) = file.flush().await {
        let _ = tokio::fs::remove_file(dest).await;
        return DownloadFileOutcome::Io(error.to_string());
    }

    DownloadFileOutcome::Saved {
        size_bytes,
        sha256_hex: hex::encode(hasher.finalize()),
    }
}

/// Downloads the staged artifact. A 404 means the agent no longer has it.
pub async fn download_backup(node: &Node, backup_id: &str) -> ByteReply {
    let response = request(node)
        .get("/v1/backups/{backupId}/content")
        .url_parameters([("backupId", backup_id)])
        .timeout(30.minutes())
        .await;

    match response {
        Ok(response) if response.successful() => ByteReply::Accepted(response.bytes().to_vec()),
        Ok(response) => ByteReply::Refused(response.status().as_u16()),
        Err(_) => ByteReply::Unreachable,
    }
}

/// Removes the staged artifact. An unknown artifact is not an error.
pub async fn discard_backup(node: &Node, backup_id: &str) -> Reply<BackupRemoval> {
    send(
        request(node)
            .delete("/v1/backups/{backupId}")
            .url_parameters([("backupId", backup_id)]),
    )
    .await
}

/// Streams an artifact file from disk to the node for a Restore.
pub async fn send_restore_file(
    node: &Node,
    restore_id: &str,
    target_type: &str,
    target_id: &str,
    path: &std::path::Path,
) -> Reply<RestoreResult> {
    send(
        request(node)
            .post("/v1/restores/{restoreId}")
            .url_parameters([("restoreId", restore_id)])
            .query([("targetType", target_type), ("targetId", target_id)])
            .timeout(30.minutes())
            .body_file(path, "application/octet-stream"),
    )
    .await
}

/// Sends the artifact to the node, which loads it into the Restore target and
/// answers only after the data work succeeded.
pub async fn send_restore(
    node: &Node,
    restore_id: &str,
    target_type: &str,
    target_id: &str,
    bytes: Vec<u8>,
) -> Reply<RestoreResult> {
    send(
        request(node)
            .post("/v1/restores/{restoreId}")
            .url_parameters([("restoreId", restore_id)])
            .query([("targetType", target_type), ("targetId", target_id)])
            .timeout(30.minutes())
            .body(bytes, "application/octet-stream"),
    )
    .await
}

/// Stops a Service container without removing it, so a later start restores the
/// same writable state.
pub async fn stop_service(node: &Node, service_id: &str) -> Reply<serde_json::Value> {
    send(
        request(node)
            .post("/v1/services/{serviceId}/stop")
            .url_parameters([("serviceId", service_id)]),
    )
    .await
}

/// Starts a container the platform previously stopped.
pub async fn start_service(node: &Node, service_id: &str) -> Reply<serde_json::Value> {
    send(
        request(node)
            .post("/v1/services/{serviceId}/start")
            .url_parameters([("serviceId", service_id)]),
    )
    .await
}

/// Stops the container and serves an administrative 503 on its hostnames.
pub async fn suspend_service(node: &Node, service_id: &str) -> Reply<serde_json::Value> {
    send(
        request(node)
            .post("/v1/services/{serviceId}/suspend")
            .url_parameters([("serviceId", service_id)]),
    )
    .await
}

#[derive(Serialize)]
struct UnsuspendRequest {
    restore: bool,
}

/// Removes the administrative 503 and starts the container again when it was
/// running before the suspension.
pub async fn unsuspend_service(node: &Node, service_id: &str, restore: bool) -> Reply<serde_json::Value> {
    send(
        request(node)
            .post("/v1/services/{serviceId}/unsuspend")
            .url_parameters([("serviceId", service_id)])
            .json(&UnsuspendRequest { restore }),
    )
    .await
}

/// Restarts a container in place, keeping its configuration and writable state.
pub async fn restart_service(node: &Node, service_id: &str) -> Reply<serde_json::Value> {
    send(
        request(node)
            .post("/v1/services/{serviceId}/restart")
            .url_parameters([("serviceId", service_id)]),
    )
    .await
}

/// Opens the Build log as a newline-delimited stream. `after` replays only the
/// events the browser has not rendered yet, so a reconnect never duplicates a line.
pub async fn open_build_logs(
    node: &Node,
    build_id: &str,
    after: i64,
) -> laravel::Result<laravel::http::client::StreamedResponse> {
    let response = request(node)
        .get("/v1/builds/{buildId}/logs")
        .url_parameters([("buildId", build_id)])
        .query([("after", after.max(0))])
        .stream()
        .await
        .map_err(|_| laravel::abort_with(StatusCode::SERVICE_UNAVAILABLE, "Log Build tidak dapat dibuka."))?;

    if !response.successful() {
        return Err(laravel::abort_with(
            StatusCode::BAD_GATEWAY,
            "Node Agent menolak stream log Build.",
        ));
    }

    Ok(response)
}

/// Opens the runtime log of a Service container as a newline-delimited stream.
pub async fn open_service_logs(
    node: &Node,
    service_id: &str,
    tail: i64,
) -> laravel::Result<laravel::http::client::StreamedResponse> {
    let response = request(node)
        .get("/v1/services/{serviceId}/logs")
        .url_parameters([("serviceId", service_id)])
        .query([("tail", tail.clamp(0, 1000))])
        .stream()
        .await
        .map_err(|_| laravel::abort_with(StatusCode::SERVICE_UNAVAILABLE, "Log Service tidak dapat dibuka."))?;

    if !response.successful() {
        return Err(laravel::abort_with(
            StatusCode::BAD_GATEWAY,
            "Node Agent menolak stream log Service.",
        ));
    }

    Ok(response)
}

/// Stops and removes a Service container and its route. Used when the Service is
/// deleted, so nothing is left orphaned on the node.
pub async fn remove_service(node: &Node, service_id: &str) -> Reply<serde_json::Value> {
    send(
        request(node)
            .delete("/v1/services/{serviceId}")
            .url_parameters([("serviceId", service_id)]),
    )
    .await
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceUsageSample {
    pub service_id: String,
    pub cpu_usage: f64,
    pub memory_usage_mb: i64,
    pub volume_usage_mb: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseUsageSample {
    pub database_name: String,
    pub usage_mb: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    pub captured_at: String,
    #[serde(default)]
    pub services: Vec<ServiceUsageSample>,
    #[serde(default)]
    pub databases: Vec<DatabaseUsageSample>,
}

/// Reads per-Service and per-Database usage from the Node Agent.
pub async fn read_usage(node: &Node) -> Reply<UsageReport> {
    send(request(node).get("/v1/usage")).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRequest {
    pub deployment_id: String,
    pub image_ref: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFinding {
    pub scanner: String,
    pub severity: String,
    pub title: String,
    #[serde(default)]
    pub details: Option<serde_json::Map<String, serde_json::Value>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub deployment_id: String,
    #[serde(default)]
    pub findings: Vec<ScanFinding>,
}

/// Scans a built image for vulnerabilities, secrets, misconfigurations, and malware.
pub async fn scan_image(node: &Node, input: &ScanRequest) -> Reply<ScanReport> {
    send(request(node).post("/v1/scans").timeout(10.minutes()).json(input)).await
}
