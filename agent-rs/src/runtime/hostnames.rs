//! Custom Domain routes. The Control Plane verifies ownership; the agent only
//! programs a route for a bare DNS name it can actually serve.
//!
//! Port of `agent/internal/runtime/hostnames.go`.

use std::sync::LazyLock;

use regex::Regex;

use super::docker::LABEL_ALIAS;
use super::manager::{container_port_of, service_container_name, service_lock_key};
use super::{Manager, RuntimeError, RuntimeResult, ServiceHostnameState, upstream};

/// One DNS label: 1-63 characters, no leading or trailing hyphen.
static HOSTNAME_LABEL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$").expect("hostname regex")
});

/// Lowercases a bare hostname and rejects schemes, ports, paths, wildcards and
/// IP literals. It is the same shape the Control Plane stores, so a route can
/// never point at a name the platform did not verify.
pub(crate) fn normalize_hostname(value: &str) -> RuntimeResult<String> {
    let hostname = value.trim().trim_end_matches('.').to_lowercase();

    if hostname.is_empty()
        || hostname.len() > 253
        || hostname.contains("://")
        || hostname.chars().any(|char| {
            matches!(
                char,
                ' ' | '\t' | '\r' | '\n' | '/' | ':' | '@' | '*' | '?' | '#'
            )
        })
    {
        return Err(RuntimeError::InvalidHostname);
    }

    let labels: Vec<&str> = hostname.split('.').collect();
    if labels.len() < 2 || !labels.iter().all(|label| HOSTNAME_LABEL.is_match(label)) {
        return Err(RuntimeError::InvalidHostname);
    }

    Ok(hostname)
}

impl Manager {
    /// Points a verified Custom Domain at the running Service container. The
    /// route dials the container's current network alias, the same upstream the
    /// Platform Subdomain uses, so both hostnames reach the same deployment.
    pub(crate) async fn add_service_hostname(
        &self,
        service_id: &str,
        hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState> {
        let normalized = normalize_hostname(hostname)?;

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

        if !info.running() {
            return Err(RuntimeError::ServiceNotRunning);
        }

        let alias = info.labels.get(LABEL_ALIAS).cloned().unwrap_or_default();
        if alias.is_empty() {
            return Err(RuntimeError::Other(format!(
                "container {} has no {} label",
                info.name, LABEL_ALIAS
            )));
        }

        let port =
            container_port_of(&info).map_err(|error| RuntimeError::Other(error.to_string()))?;

        self.router
            .put_route(super::caddy::Route {
                hostname: normalized.clone(),
                upstream: upstream(&alias, port),
                service_id: service_id.to_owned(),
                deployment_id: info
                    .labels
                    .get("stealth.deploymentId")
                    .cloned()
                    .unwrap_or_default(),
                ..super::caddy::Route::default()
            })
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        Ok(ServiceHostnameState {
            service_id: service_id.to_owned(),
            hostname: normalized,
            routed: true,
        })
    }

    /// Withdraws a Custom Domain route. It is idempotent: removing a hostname
    /// that was never routed succeeds.
    pub(crate) async fn remove_service_hostname(
        &self,
        service_id: &str,
        hostname: &str,
    ) -> RuntimeResult<ServiceHostnameState> {
        let normalized = normalize_hostname(hostname)?;

        let _unlock = self.lock_service(&service_lock_key(service_id)).await;

        self.router
            .delete_route(&normalized)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        Ok(ServiceHostnameState {
            service_id: service_id.to_owned(),
            hostname: normalized,
            routed: false,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_rejects() {
        assert_eq!(
            normalize_hostname(" Example.TEST. ").unwrap(),
            "example.test"
        );
        assert!(normalize_hostname("http://example.test").is_err());
        assert!(normalize_hostname("example.test:3000").is_err());
        assert!(normalize_hostname("localhost").is_err());
        assert!(normalize_hostname("-bad.test").is_err());
    }
}
