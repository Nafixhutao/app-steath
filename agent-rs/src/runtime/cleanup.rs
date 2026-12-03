//! Deployment abort and node-wide housekeeping.
//!
//! Port of `agent/internal/runtime/cleanup.go`.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use super::docker::{
    ContainerInfo, LABEL_DEPLOYMENT_ID, LABEL_SERVICE_ID, LABEL_TYPE, RESOURCE_TYPE_SERVICE,
    RESOURCE_TYPE_VOLUME,
};
use super::manager::{CANDIDATE_SUFFIX, service_container_name, service_lock_key};
use super::{AbortRequest, AbortResult, Manager, RuntimeError, RuntimeResult};

/// How many images of one Service survive a cleanup. A rollback needs the
/// previous deployment, and one spare leaves room for a second attempt.
pub const IMAGE_RETENTION: usize = 3;
/// How old a BuildKit cache entry must be before the weekly prune may drop it.
pub const BUILD_CACHE_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// The repository every Service image is built under.
pub const IMAGE_REPOSITORY_PREFIX: &str = "stealth/service-";

#[derive(Debug, Clone, Default)]
pub struct CleanupReport {
    pub containers_removed: i64,
    pub images_removed: i64,
    pub volumes_removed: i64,
    pub cache_pruned: bool,
}

impl Manager {
    /// Removes everything a cancelled Deployment left behind. The container that
    /// is already serving the Service is never touched.
    pub(crate) async fn abort_deployment(
        &self,
        request: AbortRequest,
    ) -> RuntimeResult<AbortResult> {
        if request.service_id.trim().is_empty() || request.deployment_id.trim().is_empty() {
            return Err(RuntimeError::InvalidDeploy(
                "invalid deploy request: serviceId and deploymentId are required".to_owned(),
            ));
        }

        let _unlock = self
            .lock_service(&service_lock_key(&request.service_id))
            .await;

        let mut result = AbortResult {
            deployment_id: request.deployment_id.clone(),
            service_id: request.service_id.clone(),
            containers_removed: 0,
            image_removed: false,
        };

        let containers = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_DEPLOYMENT_ID.to_owned(),
                request.deployment_id.clone(),
            )])))
            .await
            .map_err(|error| {
                RuntimeError::Other(format!(
                    "could not list the containers of the Deployment: {error}"
                ))
            })?;

        let serving_name = service_container_name(&request.service_id);
        for container in containers {
            // A running container under the stable name has taken traffic.
            if container.name == serving_name && container.running() {
                continue;
            }
            match self.docker.remove_container(&container.id, true).await {
                Ok(()) => result.containers_removed += 1,
                Err(error) => tracing::warn!(
                    deployment = %request.deployment_id,
                    container = %container.name,
                    "abort: could not remove container: {error}"
                ),
            }
        }

        if !request.image_ref.is_empty() {
            match self.remove_image_if_unused(&request.image_ref).await {
                Ok(removed) => result.image_removed = removed,
                Err(error) => tracing::warn!(
                    deployment = %request.deployment_id,
                    image = %request.image_ref,
                    "abort: could not remove image: {error}"
                ),
            }
        }

        Ok(result)
    }

    /// Runs the node-wide housekeeping pass: it drops containers that were never
    /// promoted, keeps only the newest images of each Service, and prunes the
    /// Build cache once a week.
    pub async fn cleanup(&self) -> RuntimeResult<CleanupReport> {
        let mut report = CleanupReport::default();

        let containers = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_SERVICE.to_owned(),
            )])))
            .await
            .map_err(|error| {
                RuntimeError::Other(format!("could not list the Service containers: {error}"))
            })?;

        for container in &containers {
            // A candidate never took traffic and has no owner once its Deploy
            // returned, so it is always safe to drop.
            if !container.name.ends_with(CANDIDATE_SUFFIX) {
                continue;
            }
            match self.docker.remove_container(&container.id, true).await {
                Ok(()) => report.containers_removed += 1,
                Err(error) => tracing::warn!(
                    container = %container.name,
                    "cleanup: could not remove leftover candidate: {error}"
                ),
            }
        }

        match self.prune_images().await {
            Ok(removed) => report.images_removed = removed,
            Err(error) => tracing::warn!("cleanup: could not prune images: {error}"),
        }
        match self.prune_orphan_volumes(&containers).await {
            Ok(removed) => report.volumes_removed = removed,
            Err(error) => tracing::warn!("cleanup: could not prune Volumes: {error}"),
        }
        match self.prune_orphan_database_volumes().await {
            Ok(removed) => report.volumes_removed += removed,
            Err(error) => tracing::warn!("cleanup: could not prune Database Volumes: {error}"),
        }
        match self.prune_orphan_php_my_admin().await {
            Ok(removed) => report.containers_removed += removed,
            Err(error) => tracing::warn!("cleanup: could not prune phpMyAdmin sidecars: {error}"),
        }
        match self.prune_orphan_database_proxies().await {
            Ok(removed) => report.containers_removed += removed,
            Err(error) => {
                tracing::warn!("cleanup: could not prune public Database proxies: {error}")
            }
        }
        match self.prune_orphan_database_proxy_volumes().await {
            Ok(removed) => report.volumes_removed += removed,
            Err(error) => {
                tracing::warn!("cleanup: could not prune public Database proxy Volumes: {error}")
            }
        }
        match self.prune_build_cache_weekly().await {
            Ok(pruned) => report.cache_pruned = pruned,
            Err(error) => tracing::warn!("cleanup: could not prune the Build cache: {error}"),
        }

        Ok(report)
    }

    /// Removes a labelled Volume whose Service has no container on this node.
    async fn prune_orphan_volumes(&self, containers: &[ContainerInfo]) -> RuntimeResult<i64> {
        let live: HashSet<&str> = containers
            .iter()
            .filter_map(|container| container.labels.get(LABEL_SERVICE_ID))
            .filter(|service_id| !service_id.is_empty())
            .map(String::as_str)
            .collect();

        let volumes = self
            .docker
            .list_volumes(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_VOLUME.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let mut removed = 0;
        for volume in volumes {
            match volume.labels.get(LABEL_SERVICE_ID) {
                Some(service_id)
                    if !service_id.is_empty() && live.contains(service_id.as_str()) =>
                {
                    continue;
                }
                _ => {}
            }
            match self.docker.remove_volume(&volume.name).await {
                Ok(_) => removed += 1,
                Err(error) => tracing::warn!(
                    volume = %volume.name,
                    "cleanup: could not remove orphan Volume: {error}"
                ),
            }
        }

        Ok(removed)
    }

    /// Keeps the newest `IMAGE_RETENTION` images of every Service and removes the
    /// rest. An image still referenced by a container is skipped.
    async fn prune_images(&self) -> RuntimeResult<i64> {
        let images = self
            .docker
            .list_images(IMAGE_REPOSITORY_PREFIX)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let protected = self.container_images().await?;

        let mut by_repository: HashMap<String, Vec<super::docker::ImageInfo>> = HashMap::new();
        for image in images {
            let Some((repository, _)) = image.reference.split_once(':') else {
                continue;
            };
            by_repository
                .entry(repository.to_owned())
                .or_default()
                .push(image);
        }

        let mut removed = 0;
        for group in by_repository.values_mut() {
            // Newest first, so everything after the retention window is a
            // candidate.
            group.sort_by_key(|left| std::cmp::Reverse(left.created_at));

            for image in group.iter().skip(IMAGE_RETENTION) {
                if protected.contains(&image.reference) {
                    continue;
                }
                match self.docker.remove_image(&image.reference).await {
                    Ok(()) => removed += 1,
                    Err(error) => tracing::warn!(
                        image = %image.reference,
                        "cleanup: could not remove image: {error}"
                    ),
                }
            }
        }

        Ok(removed)
    }

    async fn container_images(&self) -> RuntimeResult<HashSet<String>> {
        let containers = self
            .docker
            .list_containers(None)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        Ok(containers
            .into_iter()
            .map(|container| container.image)
            .filter(|image| !image.is_empty())
            .collect())
    }

    /// Deletes an image only when nothing references it.
    async fn remove_image_if_unused(&self, image_ref: &str) -> RuntimeResult<bool> {
        let used = self.container_images().await?;
        if used.contains(image_ref) {
            return Ok(false);
        }

        match self.docker.remove_image(image_ref).await {
            Ok(()) => Ok(true),
            // The Build may have been cancelled before it tagged anything.
            Err(_) => Ok(false),
        }
    }

    /// Prunes the Build cache at most once every `BUILD_CACHE_MAX_AGE`. The last
    /// run is recorded on disk so a restart does not prune again.
    async fn prune_build_cache_weekly(&self) -> RuntimeResult<bool> {
        let Some(path) = self.cleanup_state_path.clone() else {
            return Ok(false);
        };

        if let Some(last) = read_cache_prune_time(&path).await {
            if OffsetDateTime::now_utc() - last
                < time::Duration::seconds(BUILD_CACHE_MAX_AGE.as_secs() as i64)
            {
                return Ok(false);
            }
        }

        self.docker
            .prune_build_cache(BUILD_CACHE_MAX_AGE)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;
        write_cache_prune_time(&path, OffsetDateTime::now_utc()).await;

        Ok(true)
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct CleanupState {
    #[serde(rename = "lastCachePrune", default)]
    last_cache_prune: String,
}

async fn read_cache_prune_time(path: &Path) -> Option<OffsetDateTime> {
    let raw = tokio::fs::read_to_string(path).await.ok()?;
    let state: CleanupState = serde_json::from_str(&raw).ok()?;
    if state.last_cache_prune.is_empty() {
        return None;
    }

    OffsetDateTime::parse(&state.last_cache_prune, &Rfc3339).ok()
}

async fn write_cache_prune_time(path: &Path, at: OffsetDateTime) {
    let state = CleanupState {
        last_cache_prune: at.format(&Rfc3339).unwrap_or_default(),
    };
    let Ok(raw) = serde_json::to_vec(&state) else {
        tracing::warn!("cleanup: could not encode the cleanup state");
        return;
    };
    if let Some(parent) = path.parent() {
        if let Err(error) = tokio::fs::create_dir_all(parent).await {
            tracing::warn!("cleanup: could not prepare the cleanup state directory: {error}");
            return;
        }
    }
    if let Err(error) = tokio::fs::write(path, raw).await {
        tracing::warn!("cleanup: could not record the Build-cache prune: {error}");
    }
}
