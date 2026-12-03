//! Public Database proxy state. With shared engine servers a raw TCP listener
//! cannot isolate one tenant's schema, so the proxy is not offered at all; the
//! routes remain so a listener left over from the per-Project model is torn
//! down and reported truthfully.
//!
//! Port of `agent/internal/runtime/proxies.go`.

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::LazyLock;

use regex::Regex;

use super::docker::{
    LABEL_DATABASE_ID, LABEL_DATABASE_PROXY_ALLOWLIST, LABEL_DATABASE_PROXY_PORT, LABEL_PROJECT_ID,
    LABEL_TYPE, RESOURCE_TYPE_DATABASE, RESOURCE_TYPE_DATABASE_PROXY,
};
use super::manager::project_network;
use super::{
    DatabaseProxyRequest, DatabaseProxyState, Manager, RuntimeError, RuntimeResult, sanitize_id,
};

pub const MAX_DATABASE_PROXY_ALLOWLIST: usize = 50;

static NUMERIC_LABEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]+$").expect("numeric label regex"));

impl Manager {
    /// Validates the request, then refuses it: a raw TCP listener for a shared
    /// server would publish every tenant on the same port. A listener left over
    /// from the per-Project model is still torn down.
    pub(crate) async fn ensure_database_proxy_state(
        &self,
        request: DatabaseProxyRequest,
    ) -> RuntimeResult<DatabaseProxyState> {
        normalize_proxy_allowlist(&request.allowlist)?;
        if request.database_id.trim().is_empty() {
            return Err(RuntimeError::InvalidDatabaseProxy(
                "invalid database proxy request: databaseId is required".to_owned(),
            ));
        }
        if request.project_id.trim().is_empty() {
            return Err(RuntimeError::InvalidDatabaseProxy(
                "invalid database proxy request: projectId is required".to_owned(),
            ));
        }

        let _unlock = self
            .lock_service(&database_proxy_lock_key(&request.database_id))
            .await;

        self.remove_database_proxy_locked(&request.database_id)
            .await?;

        Err(RuntimeError::DatabaseProxyDisabled)
    }

    /// Reports the listener state. A missing container means the proxy is
    /// disabled, not an error.
    pub(crate) async fn get_database_proxy_state(
        &self,
        database_id: &str,
    ) -> RuntimeResult<DatabaseProxyState> {
        if database_id.trim().is_empty() {
            return Err(RuntimeError::InvalidDatabaseProxy(
                "invalid database proxy request: databaseId is required".to_owned(),
            ));
        }

        let info = match self
            .docker
            .inspect_container(&database_proxy_container_name(database_id))
            .await
        {
            Ok(info) => info,
            Err(_) => {
                return Ok(DatabaseProxyState {
                    database_id: database_id.to_owned(),
                    enabled: false,
                    allowlist: Vec::new(),
                    port: 0,
                });
            }
        };

        let port = info
            .labels
            .get(LABEL_DATABASE_PROXY_PORT)
            .filter(|value| NUMERIC_LABEL.is_match(value))
            .and_then(|value| value.parse::<i32>().ok())
            .unwrap_or_default();

        Ok(DatabaseProxyState {
            database_id: database_id.to_owned(),
            enabled: info.running(),
            port,
            allowlist: parse_proxy_allowlist_label(
                info.labels
                    .get(LABEL_DATABASE_PROXY_ALLOWLIST)
                    .map(String::as_str)
                    .unwrap_or_default(),
            ),
        })
    }

    /// Stops the listener and deletes its certificate Volume.
    pub(crate) async fn remove_database_proxy_state(
        &self,
        database_id: &str,
    ) -> RuntimeResult<bool> {
        if database_id.trim().is_empty() {
            return Err(RuntimeError::InvalidDatabaseProxy(
                "invalid database proxy request: databaseId is required".to_owned(),
            ));
        }

        let _unlock = self
            .lock_service(&database_proxy_lock_key(database_id))
            .await;

        self.remove_database_proxy_locked(database_id).await
    }

    async fn remove_database_proxy_locked(&self, database_id: &str) -> RuntimeResult<bool> {
        let mut removed = false;
        if let Ok(info) = self
            .docker
            .inspect_container(&database_proxy_container_name(database_id))
            .await
        {
            let _ = self.docker.stop_container(&info.id).await;
            self.docker
                .remove_container(&info.id, true)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
            removed = true;
        }

        let volume_removed = self
            .docker
            .remove_volume(&database_proxy_volume_name(database_id))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        Ok(removed || volume_removed)
    }

    /// Re-attaches proxy containers after a node restart.
    pub(crate) async fn reconcile_database_proxies(&self) {
        let containers = match self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE_PROXY.to_owned(),
            )])))
            .await
        {
            Ok(containers) => containers,
            Err(error) => {
                tracing::warn!("reconcile database proxies: {error}");
                return;
            }
        };

        for container in containers {
            let database_id = container
                .labels
                .get(LABEL_DATABASE_ID)
                .cloned()
                .unwrap_or_default();
            let project_id = container
                .labels
                .get(LABEL_PROJECT_ID)
                .cloned()
                .unwrap_or_default();
            if database_id.is_empty() || project_id.is_empty() {
                continue;
            }

            let network = project_network(&project_id);
            if let Err(error) = self.docker.ensure_network(&network).await {
                tracing::warn!(
                    database = %database_id,
                    "reconcile database proxy: could not ensure {network}: {error}"
                );
                continue;
            }
            if container.on_network(&network) {
                continue;
            }
            if let Err(error) = self
                .docker
                .connect_network(&network, &container.id, "dbproxy")
                .await
            {
                tracing::warn!(
                    database = %database_id,
                    "reconcile database proxy: could not attach it to {network}: {error}"
                );
            }
        }
    }

    /// Removes a listener whose Database is gone.
    pub(crate) async fn prune_orphan_database_proxies(&self) -> RuntimeResult<i64> {
        let proxies = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE_PROXY.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let databases = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;
        let live: HashSet<String> = databases
            .into_iter()
            .filter_map(|database| database.labels.get(LABEL_DATABASE_ID).cloned())
            .filter(|database_id| !database_id.is_empty())
            .collect();

        let mut removed = 0;
        for proxy in proxies {
            let database_id = proxy
                .labels
                .get(LABEL_DATABASE_ID)
                .cloned()
                .unwrap_or_default();
            if !database_id.is_empty() && live.contains(&database_id) {
                continue;
            }
            match self.docker.remove_container(&proxy.id, true).await {
                Ok(()) => {}
                Err(error) => {
                    tracing::warn!(
                        proxy = %proxy.name,
                        "cleanup: could not remove orphan public proxy: {error}"
                    );
                    continue;
                }
            }
            if let Err(error) = self
                .docker
                .remove_volume(&database_proxy_volume_name(&database_id))
                .await
            {
                tracing::warn!(
                    database = %database_id,
                    "cleanup: could not remove orphan public proxy Volume: {error}"
                );
            }
            removed += 1;
        }

        Ok(removed)
    }

    /// Removes a certificate Volume whose proxy container is gone.
    pub(crate) async fn prune_orphan_database_proxy_volumes(&self) -> RuntimeResult<i64> {
        let containers = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE_PROXY.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;
        let live: HashSet<String> = containers
            .into_iter()
            .filter_map(|container| container.labels.get(LABEL_DATABASE_ID).cloned())
            .filter(|database_id| !database_id.is_empty())
            .collect();

        let volumes = self
            .docker
            .list_volumes(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE_PROXY.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let mut removed = 0;
        for volume in volumes {
            let database_id = volume
                .labels
                .get(LABEL_DATABASE_ID)
                .cloned()
                .unwrap_or_default();
            if !database_id.is_empty() && live.contains(&database_id) {
                continue;
            }
            match self.docker.remove_volume(&volume.name).await {
                Ok(_) => removed += 1,
                Err(error) => tracing::warn!(
                    volume = %volume.name,
                    "cleanup: could not remove orphan public proxy Volume: {error}"
                ),
            }
        }

        Ok(removed)
    }
}

pub(crate) fn database_proxy_container_name(database_id: &str) -> String {
    format!("stealth-dbproxy-{}", sanitize_id(database_id))
}

pub(crate) fn database_proxy_volume_name(database_id: &str) -> String {
    format!("stealth-dbproxyvol-{}", sanitize_id(database_id))
}

fn database_proxy_lock_key(database_id: &str) -> String {
    format!("database-proxy:{database_id}")
}

/// Validates and canonicalizes the source CIDRs. A bare IP is accepted as a
/// single-host CIDR.
pub(crate) fn normalize_proxy_allowlist(values: &[String]) -> RuntimeResult<Vec<String>> {
    if values.is_empty() {
        return Err(RuntimeError::InvalidDatabaseProxy(
            "invalid database proxy request: at least one allowlist CIDR is required".to_owned(),
        ));
    }
    if values.len() > MAX_DATABASE_PROXY_ALLOWLIST {
        return Err(RuntimeError::InvalidDatabaseProxy(format!(
            "invalid database proxy request: at most {MAX_DATABASE_PROXY_ALLOWLIST} allowlist entries are allowed"
        )));
    }

    let mut seen = HashSet::new();
    let mut normalized = Vec::with_capacity(values.len());
    for value in values {
        let cidr = normalize_cidr(value)?;
        if seen.insert(cidr.clone()) {
            normalized.push(cidr);
        }
    }

    if normalized.is_empty() {
        return Err(RuntimeError::InvalidDatabaseProxy(
            "invalid database proxy request: at least one allowlist CIDR is required".to_owned(),
        ));
    }
    normalized.sort();

    Ok(normalized)
}

fn normalize_cidr(value: &str) -> RuntimeResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed
            .chars()
            .any(|char| matches!(char, '\r' | '\n' | '\t' | ' ' | ';'))
    {
        return Err(RuntimeError::InvalidDatabaseProxy(format!(
            "invalid database proxy request: {value:?} is not a valid CIDR"
        )));
    }

    if !trimmed.contains('/') {
        let ip: IpAddr = trimmed.parse().map_err(|_| {
            RuntimeError::InvalidDatabaseProxy(format!(
                "invalid database proxy request: {value:?} is not a valid CIDR"
            ))
        })?;
        return Ok(match ip {
            IpAddr::V4(ip) => format!("{ip}/32"),
            IpAddr::V6(ip) => format!("{ip}/128"),
        });
    }

    let network: ipnet::IpNet = trimmed.parse().map_err(|_| {
        RuntimeError::InvalidDatabaseProxy(format!(
            "invalid database proxy request: {value:?} is not a valid CIDR"
        ))
    })?;

    Ok(network.to_string())
}

fn parse_proxy_allowlist_label(value: &str) -> Vec<String> {
    if value.trim().is_empty() {
        return Vec::new();
    }

    value
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_allowlists() {
        let values = vec![
            "10.0.0.5".to_owned(),
            "10.0.0.5/32".to_owned(),
            "192.168.0.0/24".to_owned(),
        ];
        let normalized = normalize_proxy_allowlist(&values).unwrap();
        assert_eq!(normalized, vec!["10.0.0.5/32", "192.168.0.0/24"]);
        assert!(normalize_proxy_allowlist(&[]).is_err());
        assert!(normalize_proxy_allowlist(&["nope".to_owned()]).is_err());
    }
}
