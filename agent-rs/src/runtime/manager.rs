//! The Service runtime: turns a built image into a running container and keeps
//! Caddy in front of it correct. A Deployment only replaces the previous
//! container after the candidate answers its health check, so a broken deployment
//! never takes traffic away from a working one.
//!
//! Port of `agent/internal/runtime/manager.go`.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock as Lazy, Mutex as StdMutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use regex::Regex;
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use tokio::sync::{Mutex, mpsc};

use crate::exec::Executor;

use super::caddy::{NetworkAttacher, Route, Router};
use super::docker::{
    ContainerInfo, ContainerSpec, Docker, LABEL_ALIAS, LABEL_DEPLOYMENT_ID, LABEL_HOSTNAME,
    LABEL_ORGANIZATION_ID, LABEL_PORT, LABEL_PROJECT_ID, LABEL_SERVICE_ID, LABEL_TYPE,
    LABEL_VOLUME_NAME, LABEL_VOLUME_PATH, LABEL_VOLUME_SIZE_MB, RESOURCE_TYPE_SERVICE,
    RESOURCE_TYPE_VOLUME, VolumeSpec,
};
use super::{
    AbortRequest, AbortResult, BackupArtifact, BackupRequest, DatabasePasswordRequest,
    DatabaseProxyRequest, DatabaseProxyState, DatabaseRequest, DatabaseState, DeployRequest,
    DeployResult, LogLine, MAX_VOLUME_SIZE_MB, RestoreRequest, Runtime, RuntimeError,
    RuntimeResult, ServiceHostnameState, ServiceState, StorageBucketRemoval, StorageBucketRequest,
    StorageBucketState, UsageReport, VolumeRequest, VolumeState, sanitize_id, upstream,
};

pub const HEALTH_CHECK_TIMEOUT: Duration = Duration::from_secs(60);
pub const SUPERVISED_RESTART_POLICY: &str = "unless-stopped";
pub const UNSUPERVISED_RESTART_POLICY: &str = "no";
pub const DEPLOY_TIMEOUT: Duration = Duration::from_secs(5 * 60);
pub const CANDIDATE_SUFFIX: &str = "-candidate";

static VOLUME_NAME_PATTERN: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9_.-]*$").expect("volume name regex"));

/// The shared MinIO / storage settings, guarded as one unit like the Go manager.
#[derive(Default)]
pub(crate) struct StorageSettings {
    pub root_user: String,
    pub root_password: String,
    pub hostname: String,
    pub dir: String,
    pub users_by_bucket: HashMap<String, String>,
}

/// Owns the Service containers on this node.
pub struct Manager {
    pub(crate) docker: Arc<dyn Docker>,
    pub(crate) router: Arc<dyn Router>,
    networks: Option<Arc<dyn NetworkAttacher>>,
    pub(crate) health_timeout: Duration,
    pub(crate) poll_interval: Duration,
    /// Remembered result per Deployment id so a retried Deploy returns the same
    /// answer instead of starting a second container.
    pub(crate) deploys: Mutex<HashMap<String, DeployResult>>,
    /// Serialises the operations for one Service.
    locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    pub(crate) cleanup_state_path: Option<PathBuf>,
    pub(crate) backup_dir: Option<PathBuf>,
    pub(crate) backup_artifacts: StdMutex<HashMap<String, PathBuf>>,
    pub(crate) restore_dir: Option<PathBuf>,
    pub(crate) mysql_root_password: String,
    pub(crate) postgres_admin_password: String,
    pub(crate) php_my_admin_upstream: String,
    pub(crate) storage: Mutex<StorageSettings>,
    pub(crate) executor: Option<Arc<dyn Executor>>,
}

impl Manager {
    pub fn new(docker: Arc<dyn Docker>, router: Arc<dyn Router>) -> Self {
        Self {
            docker,
            router,
            networks: None,
            health_timeout: HEALTH_CHECK_TIMEOUT,
            poll_interval: Duration::from_secs(1),
            deploys: Mutex::new(HashMap::new()),
            locks: Mutex::new(HashMap::new()),
            cleanup_state_path: None,
            backup_dir: None,
            backup_artifacts: StdMutex::new(HashMap::new()),
            restore_dir: None,
            mysql_root_password: String::new(),
            postgres_admin_password: String::new(),
            php_my_admin_upstream: String::new(),
            storage: Mutex::new(StorageSettings::default()),
            executor: None,
        }
    }

    pub fn set_network_attacher(&mut self, networks: Arc<dyn NetworkAttacher>) {
        self.networks = Some(networks);
    }

    pub fn set_executor(&mut self, executor: Arc<dyn Executor>) {
        self.executor = Some(executor);
    }

    pub fn set_php_my_admin_upstream(&mut self, address: &str) {
        self.php_my_admin_upstream = address.to_owned();
    }

    pub fn set_cleanup_state_path(&mut self, path: impl Into<PathBuf>) {
        self.cleanup_state_path = Some(path.into());
    }

    pub fn set_backup_dir(&mut self, dir: impl Into<PathBuf>) {
        self.backup_dir = Some(dir.into());
    }

    pub fn set_restore_dir(&mut self, dir: impl Into<PathBuf>) {
        self.restore_dir = Some(dir.into());
    }

    pub fn set_database_server_passwords(&mut self, mysql: &str, postgres: &str) {
        self.mysql_root_password = mysql.to_owned();
        self.postgres_admin_password = postgres.to_owned();
    }

    pub async fn set_storage_credentials(&self, root_user: &str, root_password: &str) {
        let mut storage = self.storage.lock().await;
        storage.root_user = root_user.to_owned();
        storage.root_password = root_password.to_owned();
    }

    pub async fn set_storage_hostname(&self, hostname: &str) {
        let mut storage = self.storage.lock().await;
        storage.hostname = hostname.trim().to_owned();
    }

    pub fn set_storage_dir(&mut self, dir: &str) {
        self.storage.get_mut().dir = dir.trim().to_owned();
    }

    pub(crate) async fn lock_service(&self, key: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self.locks.lock().await;
            locks
                .entry(key.to_owned())
                .or_insert_with(|| Arc::new(Mutex::new(())))
                .clone()
        };
        lock.lock_owned().await
    }

    async fn deploy_service(&self, request: DeployRequest) -> RuntimeResult<DeployResult> {
        validate_deploy(&request)?;
        if let Some(existing) = self.finished_deploy(&request).await {
            return Ok(existing);
        }

        let _unlock = self
            .lock_service(&service_lock_key(&request.service_id))
            .await;
        if let Ok(routes) = self.router.list_routes().await {
            if routes
                .iter()
                .any(|route| route.suspended && route.service_id == request.service_id)
            {
                return Err(RuntimeError::ServiceSuspended);
            }
        }

        if let Some(existing) = self.finished_deploy(&request).await {
            return Ok(existing);
        }

        // Bounds the whole Deploy so a hung Docker call cannot hold the worker
        // forever. The Go agent detaches from caller cancellation and finishes;
        // the HTTP handler always awaits, so a timeout is the equivalent bound.
        let result = match tokio::time::timeout(DEPLOY_TIMEOUT, self.deploy_inner(&request)).await {
            Ok(result) => result,
            Err(_) => failed_result(&request, "The deployment timed out."),
        };

        self.deploys
            .lock()
            .await
            .insert(request.deployment_id.clone(), result.clone());

        Ok(result)
    }

    async fn finished_deploy(&self, request: &DeployRequest) -> Option<DeployResult> {
        if let Some(result) = self.deploys.lock().await.get(&request.deployment_id) {
            return Some(result.clone());
        }

        let info = self
            .docker
            .inspect_container(&service_container_name(&request.service_id))
            .await
            .ok()?;
        if info.labels.get(LABEL_DEPLOYMENT_ID) != Some(&request.deployment_id) {
            return None;
        }

        Some(DeployResult {
            deployment_id: request.deployment_id.clone(),
            service_id: request.service_id.clone(),
            status: "running".to_owned(),
            container_id: info.id,
            hostname: info.labels.get(LABEL_HOSTNAME).cloned().unwrap_or_default(),
            error: String::new(),
        })
    }

    async fn deploy_inner(&self, request: &DeployRequest) -> DeployResult {
        let network = project_network(&request.project_id);
        let container_name = service_container_name(&request.service_id);
        let candidate_name = candidate_container_name(&request.service_id);
        let candidate_alias = deployment_alias(&request.service_id, &request.deployment_id);

        if let Err(error) = self.docker.ensure_network(&network).await {
            return failed_result(
                request,
                &format!("Could not prepare the Project network: {error}"),
            );
        }

        if let Some(networks) = &self.networks {
            if let Err(error) = networks.join_project_network(&network).await {
                return failed_result(
                    request,
                    &format!("Could not connect the router to the Project network: {error}"),
                );
            }
        }

        // Remove a leftover candidate from a previous attempt so the name is free.
        if let Ok(stale) = self.docker.inspect_container(&candidate_name).await {
            let _ = self.docker.remove_container(&stale.id, true).await;
        }

        // A Volume is created before the container so a missing Volume is a clear
        // Deployment failure rather than a container that starts and cannot write.
        if let Some(volume) = &request.volume {
            if let Err(error) = self
                .ensure_volume_internal(VolumeRequest {
                    name: volume.name.clone(),
                    service_id: request.service_id.clone(),
                    project_id: request.project_id.clone(),
                    organization_id: request.organization_id.clone(),
                    deployment_id: request.deployment_id.clone(),
                    size_mb: volume.size_mb,
                })
                .await
            {
                return failed_result(request, &error.to_string());
            }

            match self.docker.volume_usage(&volume.name).await {
                Ok((usage, exists)) => {
                    if exists && usage > volume.size_mb as i64 {
                        return failed_result(
                            request,
                            &format!(
                                "The Volume already uses {usage} MB, which is over its {} MB limit. Free some space or raise the limit.",
                                volume.size_mb
                            ),
                        );
                    }
                }
                Err(error) => {
                    return failed_result(
                        request,
                        &format!("Could not read the Volume usage: {error}"),
                    );
                }
            }
        }

        let mut labels = HashMap::from([
            (LABEL_TYPE.to_owned(), RESOURCE_TYPE_SERVICE.to_owned()),
            (
                LABEL_ORGANIZATION_ID.to_owned(),
                request.organization_id.clone(),
            ),
            (LABEL_PROJECT_ID.to_owned(), request.project_id.clone()),
            (LABEL_SERVICE_ID.to_owned(), request.service_id.clone()),
            (
                LABEL_DEPLOYMENT_ID.to_owned(),
                request.deployment_id.clone(),
            ),
            (LABEL_HOSTNAME.to_owned(), request.hostname.clone()),
            (LABEL_PORT.to_owned(), request.container_port.to_string()),
            (LABEL_ALIAS.to_owned(), candidate_alias.clone()),
        ]);
        if let Some(volume) = &request.volume {
            labels.insert(LABEL_VOLUME_NAME.to_owned(), volume.name.clone());
            labels.insert(LABEL_VOLUME_PATH.to_owned(), volume.mount_path.clone());
            labels.insert(LABEL_VOLUME_SIZE_MB.to_owned(), volume.size_mb.to_string());
        }

        let spec = ContainerSpec {
            name: candidate_name,
            network,
            network_alias: candidate_alias.clone(),
            image: request.image_ref.clone(),
            port: request.container_port,
            cpu: request.cpu_limit,
            memory_mb: request.memory_limit_mb,
            environment: request.environment.clone(),
            volume: request.volume.clone(),
            read_only_root: true,
            labels,
            ..ContainerSpec::default()
        };

        let candidate_id = match self.docker.create_container(spec).await {
            Ok(id) => id,
            Err(error) => {
                let message = error.to_string();
                if message.contains("No such image") {
                    return failed_result(
                        request,
                        "The image for this Deployment is no longer on the node. Only the newest images of a Service are kept, so deploy again to rebuild it.",
                    );
                }
                return failed_result(
                    request,
                    &format!("Could not start the container: {message}"),
                );
            }
        };

        if let Err(error) = self.wait_healthy(&candidate_id, request).await {
            let _ = self.docker.remove_container(&candidate_id, true).await;
            return failed_result(request, &error.to_string());
        }

        if let Err(error) = self
            .docker
            .set_restart_policy(&candidate_id, SUPERVISED_RESTART_POLICY)
            .await
        {
            tracing::warn!(
                service = %request.service_id,
                "deploy: could not enable restart supervision: {error}"
            );
        }

        let previous = self.docker.inspect_container(&container_name).await.ok();
        if let Some(previous) = &previous {
            if let Err(error) = self
                .docker
                .rename_container(&previous.id, &format!("{container_name}-previous"))
                .await
            {
                let _ = self.docker.remove_container(&candidate_id, true).await;
                return failed_result(
                    request,
                    &format!("Could not retire the previous container: {error}"),
                );
            }
        }

        if let Err(error) = self
            .docker
            .rename_container(&candidate_id, &container_name)
            .await
        {
            let _ = self.docker.remove_container(&candidate_id, true).await;
            if let Some(previous) = &previous {
                let _ = self
                    .docker
                    .rename_container(&previous.id, &container_name)
                    .await;
            }
            return failed_result(
                request,
                &format!("Could not promote the container: {error}"),
            );
        }

        if let Err(error) = self
            .router
            .put_route(Route {
                hostname: request.hostname.clone(),
                upstream: upstream(&candidate_alias, request.container_port),
                service_id: request.service_id.clone(),
                deployment_id: request.deployment_id.clone(),
                ..Route::default()
            })
            .await
        {
            let _ = self.docker.remove_container(&candidate_id, true).await;
            if let Some(previous) = &previous {
                let _ = self
                    .docker
                    .rename_container(&previous.id, &container_name)
                    .await;
            }
            return failed_result(request, &format!("Could not update the route: {error}"));
        }

        if let Some(previous) = &previous {
            if let Some(previous_alias) = previous.labels.get(LABEL_ALIAS) {
                if !previous_alias.is_empty() {
                    let previous_port =
                        container_port_of(previous).unwrap_or(request.container_port);
                    let old_upstream = upstream(previous_alias, previous_port);
                    let new_upstream = upstream(&candidate_alias, request.container_port);
                    if old_upstream != new_upstream {
                        if let Err(error) = self
                            .repoint_routes(&old_upstream, &new_upstream, request)
                            .await
                        {
                            tracing::warn!(
                                service = %request.service_id,
                                "deploy: could not move Custom Domain routes: {error}"
                            );
                        }
                    }
                }
            }

            let _ = self.docker.stop_container(&previous.id).await;
            let _ = self.docker.remove_container(&previous.id, false).await;
        }

        DeployResult {
            deployment_id: request.deployment_id.clone(),
            service_id: request.service_id.clone(),
            status: "running".to_owned(),
            container_id: candidate_id,
            hostname: request.hostname.clone(),
            error: String::new(),
        }
    }

    pub(crate) async fn ensure_volume_internal(&self, request: VolumeRequest) -> RuntimeResult<()> {
        validate_volume_request(&request)?;

        let mut labels = HashMap::from([
            (LABEL_TYPE.to_owned(), RESOURCE_TYPE_VOLUME.to_owned()),
            (
                LABEL_ORGANIZATION_ID.to_owned(),
                request.organization_id.clone(),
            ),
            (LABEL_PROJECT_ID.to_owned(), request.project_id.clone()),
            (LABEL_SERVICE_ID.to_owned(), request.service_id.clone()),
        ]);
        if !request.deployment_id.is_empty() {
            labels.insert(
                LABEL_DEPLOYMENT_ID.to_owned(),
                request.deployment_id.clone(),
            );
        }

        self.docker
            .ensure_volume(VolumeSpec {
                name: request.name,
                size_mb: request.size_mb,
                labels,
            })
            .await
            .map_err(|error| RuntimeError::Other(format!("Could not prepare the Volume: {error}")))
    }

    pub(crate) async fn volume_state(
        &self,
        name: &str,
        size_mb: i32,
    ) -> RuntimeResult<VolumeState> {
        let (usage, exists) = self
            .docker
            .volume_usage(name)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        Ok(VolumeState {
            name: name.to_owned(),
            size_mb,
            usage_mb: usage,
            exists,
        })
    }

    async fn wait_healthy(&self, container_id: &str, request: &DeployRequest) -> RuntimeResult<()> {
        let deadline = Instant::now() + self.health_timeout;
        let path = if request.health_path.is_empty() {
            "/"
        } else {
            &request.health_path
        };

        let mut last_error: Option<String>;
        loop {
            match self
                .docker
                .probe(container_id, &probe_script(request.container_port, path))
                .await
            {
                Ok(()) => return Ok(()),
                Err(error) => last_error = Some(error.to_string()),
            }

            // A container that already exited will never become healthy.
            if let Ok(info) = self.docker.inspect_container(container_id).await {
                if info.state == "exited" {
                    return Err(RuntimeError::Other(
                        "The container exited before it became healthy.".to_owned(),
                    ));
                }
            }

            if Instant::now() >= deadline {
                return Err(RuntimeError::Other(format!(
                    "The container did not become healthy within {:?}: {}",
                    self.health_timeout,
                    last_error.as_deref().unwrap_or_default().trim()
                )));
            }

            tokio::time::sleep(self.poll_interval).await;
        }
    }

    async fn stop_service(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        let _unlock = self.lock_service(&service_lock_key(service_id)).await;

        let info = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
            .map_err(|_| RuntimeError::UnknownService)?;

        if let Err(error) = self
            .docker
            .set_restart_policy(&info.id, UNSUPERVISED_RESTART_POLICY)
            .await
        {
            tracing::warn!(service = %service_id, "stop: could not clear restart supervision: {error}");
        }

        self.docker
            .stop_container(&info.id)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        if let Some(hostname) = info.labels.get(LABEL_HOSTNAME) {
            if !hostname.is_empty() {
                self.router
                    .delete_route(hostname)
                    .await
                    .map_err(|error| RuntimeError::Other(error.to_string()))?;
            }
        }

        self.service_state(service_id).await
    }

    async fn set_suspended_route(&self, service_id: &str, suspended: bool) -> RuntimeResult<()> {
        let info = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
            .map_err(|_| RuntimeError::UnknownService)?;
        let Some(hostname) = info.labels.get(LABEL_HOSTNAME) else {
            return Ok(());
        };
        if hostname.is_empty() {
            return Ok(());
        }
        let port = container_port_of(&info).unwrap_or(0);

        self.router
            .set_suspended_route(Route {
                hostname: hostname.clone(),
                upstream: upstream(
                    info.labels
                        .get(LABEL_ALIAS)
                        .map(String::as_str)
                        .unwrap_or_default(),
                    port,
                ),
                service_id: service_id.to_owned(),
                deployment_id: info
                    .labels
                    .get(LABEL_DEPLOYMENT_ID)
                    .cloned()
                    .unwrap_or_default(),
                suspended,
                ..Route::default()
            })
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))
    }

    async fn suspend_service(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        let info = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
            .map_err(|_| RuntimeError::UnknownService)?;
        let _unlock = self.lock_service(&service_lock_key(service_id)).await;
        let state = self.service_state(service_id).await?;

        self.set_suspended_route(service_id, true).await?;

        if info.running() {
            if let Err(error) = self
                .docker
                .set_restart_policy(&info.id, UNSUPERVISED_RESTART_POLICY)
                .await
            {
                tracing::warn!(service = %service_id, "suspend: could not clear restart supervision: {error}");
            }
            self.docker
                .stop_container(&info.id)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
        }

        Ok(state)
    }

    async fn unsuspend_service(&self, service_id: &str, restore: bool) -> RuntimeResult<()> {
        let _unlock = self.lock_service(&service_lock_key(service_id)).await;
        let info = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
            .map_err(|_| RuntimeError::UnknownService)?;

        if restore && !info.running() {
            self.docker
                .start_container(&info.id)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
        }

        if restore {
            if let Err(error) = self
                .docker
                .set_restart_policy(&info.id, SUPERVISED_RESTART_POLICY)
                .await
            {
                tracing::warn!(service = %service_id, "unsuspend: could not enable restart supervision: {error}");
            }
            self.restore_service_routes(service_id, &info).await?;
        }

        let routes = self
            .router
            .list_routes()
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;
        for mut route in routes {
            if !route.suspended || route.service_id != service_id {
                continue;
            }
            if restore {
                route.suspended = false;
                self.router
                    .set_suspended_route(route)
                    .await
                    .map_err(|error| RuntimeError::Other(error.to_string()))?;
                continue;
            }
            self.router
                .delete_route(&route.hostname)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
        }

        Ok(())
    }

    async fn restore_service_routes(
        &self,
        service_id: &str,
        info: &ContainerInfo,
    ) -> RuntimeResult<()> {
        let port =
            container_port_of(info).map_err(|error| RuntimeError::Other(error.to_string()))?;
        let base = Route {
            upstream: upstream(
                info.labels
                    .get(LABEL_ALIAS)
                    .map(String::as_str)
                    .unwrap_or_default(),
                port,
            ),
            service_id: service_id.to_owned(),
            deployment_id: info
                .labels
                .get(LABEL_DEPLOYMENT_ID)
                .cloned()
                .unwrap_or_default(),
            ..Route::default()
        };

        if let Some(hostname) = info.labels.get(LABEL_HOSTNAME) {
            if !hostname.is_empty() {
                let mut route = base.clone();
                route.hostname = hostname.clone();
                self.router
                    .set_suspended_route(route)
                    .await
                    .map_err(|error| RuntimeError::Other(error.to_string()))?;
            }
        }

        let routes = self
            .router
            .list_routes()
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;
        for mut route in routes {
            if !route.suspended || route.service_id != service_id {
                continue;
            }
            route.suspended = false;
            if route.upstream.is_empty() {
                route.upstream = base.upstream.clone();
            }
            self.router
                .set_suspended_route(route)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
        }

        Ok(())
    }

    async fn start_service(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        let _unlock = self.lock_service(&service_lock_key(service_id)).await;

        let info = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
            .map_err(|_| RuntimeError::UnknownService)?;
        if let Ok(routes) = self.router.list_routes().await {
            if routes
                .iter()
                .any(|route| route.suspended && route.service_id == service_id)
            {
                return Err(RuntimeError::ServiceSuspended);
            }
        }

        self.docker
            .start_container(&info.id)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        if let Err(error) = self
            .docker
            .set_restart_policy(&info.id, SUPERVISED_RESTART_POLICY)
            .await
        {
            tracing::warn!(service = %service_id, "start: could not enable restart supervision: {error}");
        }

        self.restore_route(&info).await?;

        self.service_state(service_id).await
    }

    async fn restart_service(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        let _unlock = self.lock_service(&service_lock_key(service_id)).await;

        let info = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
            .map_err(|_| RuntimeError::UnknownService)?;

        self.docker
            .restart_container(&info.id)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        if let Err(error) = self
            .docker
            .set_restart_policy(&info.id, SUPERVISED_RESTART_POLICY)
            .await
        {
            tracing::warn!(service = ?service_id, "restart: could not enable restart supervision: {error}");
        }

        self.restore_route(&info).await?;

        self.service_state(service_id).await
    }

    async fn remove_service(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        let _unlock = self.lock_service(&service_lock_key(service_id)).await;

        if let Ok(info) = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
        {
            if let Some(hostname) = info.labels.get(LABEL_HOSTNAME) {
                if !hostname.is_empty() {
                    self.router
                        .delete_route(hostname)
                        .await
                        .map_err(|error| RuntimeError::Other(error.to_string()))?;
                }
            }

            if let Some(alias) = info.labels.get(LABEL_ALIAS) {
                if !alias.is_empty() {
                    if let Ok(port) = container_port_of(&info) {
                        self.remove_routes_for_upstream(&upstream(alias, port))
                            .await?;
                    }
                }
            }

            let _ = self.docker.stop_container(&info.id).await;
            self.docker
                .remove_container(&info.id, true)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
        }

        let volumes = self
            .docker
            .list_volumes(Some(&HashMap::from([
                (LABEL_TYPE.to_owned(), RESOURCE_TYPE_VOLUME.to_owned()),
                (LABEL_SERVICE_ID.to_owned(), service_id.to_owned()),
            ])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;
        for volume in volumes {
            self.docker
                .remove_volume(&volume.name)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
        }

        Ok(ServiceState {
            service_id: service_id.to_owned(),
            status: "absent".to_owned(),
            ..ServiceState::default()
        })
    }

    pub(crate) async fn service_state(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        let Ok(info) = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
        else {
            return Ok(ServiceState {
                service_id: service_id.to_owned(),
                status: "absent".to_owned(),
                ..ServiceState::default()
            });
        };

        let status = if info.restarting || info.state == "restarting" {
            "restarting"
        } else if info.running() {
            "running"
        } else {
            "stopped"
        };

        Ok(ServiceState {
            service_id: service_id.to_owned(),
            status: status.to_owned(),
            container_id: info.id,
            deployment_id: info
                .labels
                .get(LABEL_DEPLOYMENT_ID)
                .cloned()
                .unwrap_or_default(),
            hostname: info.labels.get(LABEL_HOSTNAME).cloned().unwrap_or_default(),
            restart_count: info.restart_count,
        })
    }

    /// Rebuilds the node's view after an agent restart. Containers carry the
    /// labels the agent wrote, so it can re-attach each running Service to the
    /// Project network and re-program its route without duplicating either.
    pub async fn reconcile(&self) -> RuntimeResult<()> {
        let containers = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_SERVICE.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let mut existing = self
            .router
            .list_routes()
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let php_my_admin = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                super::docker::RESOURCE_TYPE_DATABASE_PHP_MY_ADMIN.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let mut containers = containers;
        for container in &mut containers {
            if container.running()
                || !supervised(container)
                || container.state == "restarting"
                || container.name.ends_with(CANDIDATE_SUFFIX)
            {
                continue;
            }
            if let Err(error) = self.docker.start_container(&container.id).await {
                tracing::warn!(
                    service = ?container.labels.get(LABEL_SERVICE_ID),
                    "reconcile: could not restart: {error}"
                );
                continue;
            }
            if let Ok(info) = self.docker.inspect_container(&container.id).await {
                *container = info;
            }
        }

        let mut live = std::collections::HashSet::new();
        let mut live_upstreams = std::collections::HashSet::new();
        let suspended: std::collections::HashSet<String> = existing
            .iter()
            .filter(|route| route.suspended)
            .map(|route| route.hostname.clone())
            .collect();

        for container in &containers {
            if !container.running() {
                continue;
            }
            if let Some(hostname) = container.labels.get(LABEL_HOSTNAME) {
                if !hostname.is_empty() {
                    live.insert(hostname.clone());
                }
            }
            if let Some(alias) = container.labels.get(LABEL_ALIAS) {
                if !alias.is_empty() {
                    if let Ok(port) = container_port_of(container) {
                        live_upstreams.insert(upstream(alias, port));
                    }
                }
            }
        }
        for container in &php_my_admin {
            if !container.running() {
                continue;
            }
            if let Some(hostname) = container.labels.get(LABEL_HOSTNAME) {
                if !hostname.is_empty() {
                    live.insert(hostname.clone());
                }
            }
            live_upstreams.insert(upstream(
                super::databases::PHP_MY_ADMIN_ALIAS,
                super::databases::PHP_MY_ADMIN_PORT,
            ));
        }

        existing.retain(|route| {
            if route.suspended {
                return true;
            }
            if live.contains(&route.hostname) || live_upstreams.contains(&route.upstream) {
                return true;
            }
            true
        });

        // Remove routes that no longer have a live container.
        let stale: Vec<Route> = existing
            .iter()
            .filter(|route| {
                !route.suspended
                    && !live.contains(&route.hostname)
                    && !live_upstreams.contains(&route.upstream)
            })
            .cloned()
            .collect();
        for route in stale {
            if let Err(error) = self.router.delete_route(&route.hostname).await {
                tracing::warn!(hostname = %route.hostname, "reconcile: could not remove stale route: {error}");
            }
        }

        for container in &containers {
            if !container.running() && !supervised(container) {
                continue;
            }
            if container.name.ends_with(CANDIDATE_SUFFIX) {
                continue;
            }

            if container.running() && container.restart_policy == UNSUPERVISED_RESTART_POLICY {
                if let Err(error) = self
                    .docker
                    .set_restart_policy(&container.id, SUPERVISED_RESTART_POLICY)
                    .await
                {
                    tracing::warn!(
                        service = ?container.labels.get(LABEL_SERVICE_ID),
                        "reconcile: could not enable restart supervision: {error}"
                    );
                }
            }

            let service_id = container
                .labels
                .get(LABEL_SERVICE_ID)
                .cloned()
                .unwrap_or_default();
            let hostname = container
                .labels
                .get(LABEL_HOSTNAME)
                .cloned()
                .unwrap_or_default();
            if suspended.contains(&hostname) {
                continue;
            }
            let project_id = container
                .labels
                .get(LABEL_PROJECT_ID)
                .cloned()
                .unwrap_or_default();
            let alias = container
                .labels
                .get(LABEL_ALIAS)
                .cloned()
                .unwrap_or_default();
            if service_id.is_empty()
                || hostname.is_empty()
                || project_id.is_empty()
                || alias.is_empty()
            {
                continue;
            }

            let network = project_network(&project_id);
            if let Some(networks) = &self.networks {
                if let Err(error) = networks.join_project_network(&network).await {
                    tracing::warn!(network = %network, "reconcile: could not connect the router: {error}");
                }
            }
            if !container.on_network(&network) {
                if let Err(error) = self
                    .docker
                    .connect_network(&network, &container.id, &alias)
                    .await
                {
                    tracing::warn!(service = %service_id, "reconcile: could not attach to its network: {error}");
                    continue;
                }
            }

            let Ok(port) = container_port_of(container) else {
                continue;
            };

            if let Err(error) = self
                .router
                .put_route(Route {
                    hostname,
                    upstream: upstream(&alias, port),
                    service_id,
                    deployment_id: container
                        .labels
                        .get(LABEL_DEPLOYMENT_ID)
                        .cloned()
                        .unwrap_or_default(),
                    ..Route::default()
                })
                .await
            {
                tracing::warn!("reconcile: could not restore route: {error}");
            }
        }

        self.reconcile_databases().await;
        self.reconcile_database_proxies().await;

        Ok(())
    }

    async fn restore_route(&self, info: &ContainerInfo) -> RuntimeResult<()> {
        let hostname = info.labels.get(LABEL_HOSTNAME).cloned().unwrap_or_default();
        let alias = info.labels.get(LABEL_ALIAS).cloned().unwrap_or_default();
        if hostname.is_empty() || alias.is_empty() {
            return Ok(());
        }

        let port =
            container_port_of(info).map_err(|error| RuntimeError::Other(error.to_string()))?;

        self.router
            .put_route(Route {
                hostname,
                upstream: upstream(&alias, port),
                service_id: info
                    .labels
                    .get(LABEL_SERVICE_ID)
                    .cloned()
                    .unwrap_or_default(),
                deployment_id: info
                    .labels
                    .get(LABEL_DEPLOYMENT_ID)
                    .cloned()
                    .unwrap_or_default(),
                ..Route::default()
            })
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))
    }

    async fn repoint_routes(
        &self,
        old_upstream: &str,
        new_upstream: &str,
        request: &DeployRequest,
    ) -> RuntimeResult<()> {
        let routes = self
            .router
            .list_routes()
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        for route in routes {
            if route.upstream != old_upstream || route.hostname == request.hostname {
                continue;
            }

            self.router
                .put_route(Route {
                    hostname: route.hostname,
                    upstream: new_upstream.to_owned(),
                    service_id: request.service_id.clone(),
                    deployment_id: request.deployment_id.clone(),
                    ..Route::default()
                })
                .await
                .map_err(|error| RuntimeError::Other(format!("move route: {error}")))?;
        }

        Ok(())
    }

    async fn remove_routes_for_upstream(&self, upstream: &str) -> RuntimeResult<()> {
        let routes = self
            .router
            .list_routes()
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        for route in routes {
            if route.upstream != upstream {
                continue;
            }
            self.router
                .delete_route(&route.hostname)
                .await
                .map_err(|error| RuntimeError::Other(format!("remove route: {error}")))?;
        }

        Ok(())
    }

    /// Stops a Service container whose Volume is over its limit. Docker's local
    /// driver cannot enforce a per-Volume quota, so the node measures and stops
    /// the writer instead of letting it fill the disk.
    pub async fn enforce_volumes(&self) -> RuntimeResult<i64> {
        let containers = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_SERVICE.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let mut stopped = 0;
        for container in containers {
            if !container.running() {
                continue;
            }

            let Some(name) = container.labels.get(LABEL_VOLUME_NAME) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            let size_mb: i32 = match container
                .labels
                .get(LABEL_VOLUME_SIZE_MB)
                .and_then(|value| value.parse().ok())
            {
                Some(size_mb) if size_mb > 0 => size_mb,
                _ => continue,
            };

            let Ok((usage, exists)) = self.docker.volume_usage(name).await else {
                continue;
            };
            if !exists || usage <= size_mb as i64 {
                continue;
            }

            tracing::warn!(
                volume = %name,
                usage,
                size_mb,
                service = ?container.labels.get(LABEL_SERVICE_ID),
                "volume is over its limit; stopping the Service"
            );
            if let Err(error) = self.docker.stop_container(&container.id).await {
                tracing::warn!(volume = %name, "could not stop the over-quota container: {error}");
                continue;
            }
            stopped += 1;
        }

        Ok(stopped)
    }
}

#[async_trait]
impl Runtime for Manager {
    async fn deploy(&self, request: DeployRequest) -> RuntimeResult<DeployResult> {
        self.deploy_service(request).await
    }

    async fn stop(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        self.stop_service(service_id).await
    }

    async fn suspend(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        self.suspend_service(service_id).await
    }

    async fn unsuspend(&self, service_id: &str, restore: bool) -> RuntimeResult<()> {
        self.unsuspend_service(service_id, restore).await
    }

    async fn start(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        self.start_service(service_id).await
    }

    async fn restart(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        self.restart_service(service_id).await
    }

    async fn remove(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        self.remove_service(service_id).await
    }

    async fn state(&self, service_id: &str) -> RuntimeResult<ServiceState> {
        self.service_state(service_id).await
    }

    async fn abort(&self, request: AbortRequest) -> RuntimeResult<AbortResult> {
        self.abort_deployment(request).await
    }

    async fn ensure_volume(&self, request: VolumeRequest) -> RuntimeResult<VolumeState> {
        self.ensure_volume_internal(request.clone()).await?;
        self.volume_state(&request.name, request.size_mb).await
    }

    async fn get_volume(&self, name: &str, size_mb: i32) -> RuntimeResult<VolumeState> {
        if name.trim().is_empty() {
            return Err(RuntimeError::InvalidVolume(
                "invalid deploy request: volume name is required".to_owned(),
            ));
        }
        self.volume_state(name, size_mb).await
    }

    async fn remove_volume(&self, name: &str) -> RuntimeResult<bool> {
        if name.trim().is_empty() {
            return Err(RuntimeError::InvalidVolume(
                "invalid deploy request: volume name is required".to_owned(),
            ));
        }
        self.docker
            .remove_volume(name)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))
    }

    async fn ensure_database(&self, request: DatabaseRequest) -> RuntimeResult<DatabaseState> {
        self.ensure_database_state(request).await
    }

    async fn get_database(&self, id: &str, storage_limit_mb: i32) -> RuntimeResult<DatabaseState> {
        self.get_database_state(id, storage_limit_mb).await
    }

    async fn remove_database(&self, id: &str) -> RuntimeResult<bool> {
        self.remove_database_state(id).await
    }

    async fn rotate_database_password(
        &self,
        request: DatabasePasswordRequest,
    ) -> RuntimeResult<DatabaseState> {
        self.rotate_database_password_state(request).await
    }

    async fn ensure_database_proxy(
        &self,
        request: DatabaseProxyRequest,
    ) -> RuntimeResult<DatabaseProxyState> {
        self.ensure_database_proxy_state(request).await
    }

    async fn get_database_proxy(&self, id: &str) -> RuntimeResult<DatabaseProxyState> {
        self.get_database_proxy_state(id).await
    }

    async fn remove_database_proxy(&self, id: &str) -> RuntimeResult<bool> {
        self.remove_database_proxy_state(id).await
    }

    async fn provision_storage_bucket(
        &self,
        request: StorageBucketRequest,
    ) -> RuntimeResult<StorageBucketState> {
        self.provision_storage_bucket_state(request).await
    }

    async fn get_storage_bucket(
        &self,
        id: &str,
        quota_mb: i32,
    ) -> RuntimeResult<StorageBucketState> {
        self.get_storage_bucket_state(id, quota_mb).await
    }

    async fn remove_storage_bucket(&self, id: &str) -> RuntimeResult<StorageBucketRemoval> {
        self.remove_storage_bucket_state(id).await
    }

    async fn backup(&self, request: BackupRequest) -> RuntimeResult<BackupArtifact> {
        self.backup_artifact(request).await
    }

    fn backup_content(&self, id: &str) -> RuntimeResult<(PathBuf, i64)> {
        self.backup_content_path(id)
    }

    fn remove_backup(&self, id: &str) -> RuntimeResult<bool> {
        self.remove_backup_artifact(id)
    }

    async fn restore(
        &self,
        request: RestoreRequest,
        body: Box<dyn tokio::io::AsyncRead + Send + Unpin>,
    ) -> RuntimeResult<crate::api::contract::RestoreResult> {
        self.restore_artifact(request, body).await
    }

    async fn add_hostname(
        &self,
        service_id: &str,
        hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState> {
        self.add_service_hostname(service_id, hostname).await
    }

    async fn remove_hostname(
        &self,
        service_id: &str,
        hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState> {
        self.remove_service_hostname(service_id, hostname).await
    }

    async fn usage(&self) -> RuntimeResult<UsageReport> {
        self.usage_report().await
    }

    async fn logs(
        &self,
        service_id: &str,
        tail: usize,
    ) -> RuntimeResult<mpsc::UnboundedReceiver<LogLine>> {
        let info = self
            .docker
            .inspect_container(&service_container_name(service_id))
            .await
            .map_err(|_| RuntimeError::UnknownService)?;

        let (sender, receiver) = mpsc::unbounded_channel();
        let docker = self.docker.clone();
        tokio::spawn(async move {
            let mut on_line = |written_at: OffsetDateTime, message: String| {
                let timestamp = written_at
                    .format(&Rfc3339)
                    .unwrap_or_else(|_| written_at.to_string());
                let _ = sender.send(LogLine { timestamp, message });
            };
            let _ = docker
                .logs(
                    &info.id,
                    tail.min(i32::MAX as usize) as i32,
                    false,
                    &mut on_line,
                )
                .await;
        });

        Ok(receiver)
    }
}

/// Builds a runtime used by `main`: Docker plus the Caddy admin API.
pub fn build(
    executor: Arc<dyn Executor>,
    work_root: &std::path::Path,
    router: Arc<dyn Router>,
    caddy_container: &str,
) -> Manager {
    let docker = Arc::new(super::docker::CliDocker::new(
        executor.clone(),
        "busybox:1.36",
    ));
    let mut manager = Manager::new(docker.clone(), router);
    manager.set_executor(executor);
    manager.set_network_attacher(Arc::new(super::caddy::CaddyAttacher::new(
        docker,
        caddy_container,
    )));
    manager.set_cleanup_state_path(work_root.join("cleanup.json"));
    manager.set_backup_dir(work_root.join("backups"));
    manager.set_restore_dir(work_root.join("restores"));
    manager.set_storage_dir(&work_root.join("storage").to_string_lossy());

    manager
}

fn validate_deploy(request: &DeployRequest) -> RuntimeResult<()> {
    let detail = if request.deployment_id.trim().is_empty() {
        Some("deploymentId is required")
    } else if request.service_id.trim().is_empty() {
        Some("serviceId is required")
    } else if request.project_id.trim().is_empty() {
        Some("projectId is required")
    } else if request.image_ref.trim().is_empty() {
        Some("imageRef is required")
    } else if request.hostname.trim().is_empty() {
        Some("hostname is required")
    } else if !(1..=65535).contains(&request.container_port) {
        Some("containerPort must be between 1 and 65535")
    } else if request.memory_limit_mb <= 0 {
        Some("memoryLimitMb must be positive")
    } else if request.cpu_limit <= 0.0 {
        Some("cpuLimit must be positive")
    } else {
        None
    };

    match detail {
        Some(detail) => Err(RuntimeError::InvalidDeploy(format!(
            "invalid deploy request: {detail}"
        ))),
        None => Ok(()),
    }
}

fn validate_volume_request(request: &VolumeRequest) -> RuntimeResult<()> {
    let detail = if !VOLUME_NAME_PATTERN.is_match(&request.name) {
        return Err(RuntimeError::InvalidDeploy(format!(
            "invalid deploy request: volume name {:?} is not a valid Docker volume name",
            request.name
        )));
    } else if request.service_id.trim().is_empty() {
        Some("serviceId is required")
    } else if request.project_id.trim().is_empty() {
        Some("projectId is required")
    } else if request.organization_id.trim().is_empty() {
        Some("organizationId is required")
    } else if request.size_mb <= 0 || request.size_mb > MAX_VOLUME_SIZE_MB {
        return Err(RuntimeError::InvalidDeploy(format!(
            "invalid deploy request: sizeMb must be between 1 and {MAX_VOLUME_SIZE_MB}"
        )));
    } else {
        None
    };

    match detail {
        Some(detail) => Err(RuntimeError::InvalidDeploy(format!(
            "invalid deploy request: {detail}"
        ))),
        None => Ok(()),
    }
}

fn failed_result(request: &DeployRequest, message: &str) -> DeployResult {
    DeployResult {
        deployment_id: request.deployment_id.clone(),
        service_id: request.service_id.clone(),
        status: "failed".to_owned(),
        hostname: request.hostname.clone(),
        error: message.to_owned(),
        container_id: String::new(),
    }
}

/// Supervised means the agent wants the container running. The Docker restart
/// policy is the durable desired state: `no` is written before a deliberate stop
/// or suspension, and `unless-stopped` when a Service becomes live.
pub(crate) fn supervised(container: &ContainerInfo) -> bool {
    !container.restart_policy.is_empty() && container.restart_policy != UNSUPERVISED_RESTART_POLICY
}

pub(crate) fn service_lock_key(service_id: &str) -> String {
    format!("service:{service_id}")
}

/// The per-Project bridge network.
pub(crate) fn project_network(project_id: &str) -> String {
    format!("stealth-project-{}", sanitize_id(project_id))
}

/// The stable container name per Service.
pub(crate) fn service_container_name(service_id: &str) -> String {
    format!("stealth-svc-{}", sanitize_id(service_id))
}

pub(crate) fn candidate_container_name(service_id: &str) -> String {
    format!("{}{CANDIDATE_SUFFIX}", service_container_name(service_id))
}

/// The network name a container answers to. It is unique per Deployment, so a
/// route swap is atomic.
fn deployment_alias(service_id: &str, deployment_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(service_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(deployment_id.as_bytes());
    let sum = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for byte in sum {
        hex.push_str(&format!("{byte:02x}"));
    }

    format!("svc-{}", &hex[..32])
}

pub(crate) fn container_port_of(info: &ContainerInfo) -> Result<i32, String> {
    let Some(value) = info.labels.get(LABEL_PORT) else {
        return Err(format!(
            "container {} has no {} label",
            info.name, LABEL_PORT
        ));
    };
    match value.parse::<i32>() {
        Ok(port) if (1..=65535).contains(&port) => Ok(port),
        _ => Err(format!(
            "container {} has an invalid {} label {value:?}",
            info.name, LABEL_PORT
        )),
    }
}

fn probe_script(port: i32, path: &str) -> String {
    format!(
        "nc -z -w 2 127.0.0.1 {port} || {{ echo \"nothing is listening on port {port}\"; exit 1; }}; \
         wget -q -T 5 -O /dev/null http://{}{path} || {{ echo \"GET {path} did not return a 2xx response\"; exit 1; }}",
        upstream("127.0.0.1", port)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derives_stable_names() {
        assert_eq!(project_network("a-b"), "stealth-project-a-b");
        assert_eq!(service_container_name("abc"), "stealth-svc-abc");
        let alias = deployment_alias("service", "deployment");
        assert!(alias.starts_with("svc-"));
        assert_eq!(alias.len(), 4 + 32);
    }

    #[test]
    fn rejects_an_incomplete_deploy() {
        let request = DeployRequest {
            deployment_id: String::new(),
            service_id: "service".to_owned(),
            project_id: "project".to_owned(),
            organization_id: "org".to_owned(),
            hostname: "example.test".to_owned(),
            image_ref: "image".to_owned(),
            container_port: 3000,
            health_path: "/".to_owned(),
            cpu_limit: 0.5,
            memory_limit_mb: 512,
            environment: HashMap::new(),
            volume: None,
        };
        assert!(matches!(
            validate_deploy(&request),
            Err(RuntimeError::InvalidDeploy(_))
        ));
    }

    #[test]
    fn probe_script_names_both_failures() {
        let script = probe_script(3000, "/health");
        assert!(script.contains("nc -z"));
        assert!(script.contains("wget"));
        assert!(script.contains("/health"));
    }
}
