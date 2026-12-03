//! Programs Caddy's reverse proxy through its admin API.
//!
//! The admin API is used instead of rewriting a config file, so a route swap is
//! a single atomic request and never leaves Caddy with a half-written
//! configuration. This is a port of `agent/internal/runtime/caddy.go`.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tokio::sync::Mutex;

use super::docker::Docker;

/// One hostname the agent wants Caddy to serve.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Route {
    pub hostname: String,
    /// When set, restricts the route to requests under that path (Caddy glob
    /// syntax, e.g. `/_sso*`). Empty means the whole hostname.
    pub path: String,
    /// The `host:port` Caddy dials inside the Project network.
    pub upstream: String,
    pub service_id: String,
    pub deployment_id: String,
    pub suspended: bool,
    /// When set, rewrites the request URI to that path before proxying.
    pub rewrite_to: String,
}

/// Programs Caddy's reverse proxy.
#[async_trait]
pub trait Router: Send + Sync {
    async fn put_route(&self, route: Route) -> RouterResult<()>;
    async fn delete_route(&self, hostname: &str) -> RouterResult<()>;
    async fn list_routes(&self) -> RouterResult<Vec<Route>>;
    /// Suspends or restores the hostname route. It is part of the boundary
    /// because the Manager needs it while executing a Service operation.
    async fn set_suspended_route(&self, route: Route) -> RouterResult<()>;
}

/// Makes the routing tier reachable from a Project network.
#[async_trait]
pub trait NetworkAttacher: Send + Sync {
    async fn join_project_network(&self, network: &str) -> RouterResult<()>;
}

/// The name of the Caddy server the agent manages.
const CADDY_SERVER_ID: &str = "stealth";

#[derive(Debug, thiserror::Error)]
pub enum CaddyError {
    #[error("{0}")]
    Transport(String),
    #[error("caddy admin API returned {status}: {body}")]
    Api { status: u16, body: String },
    #[error("{0}")]
    Other(String),
}

pub type RouterResult<T> = Result<T, CaddyError>;

impl CaddyError {
    fn other(message: impl Into<String>) -> Self {
        Self::Other(message.into())
    }
}

/// Talks to the Caddy admin API.
pub struct CaddyRouter {
    admin_url: String,
    client: reqwest::Client,
    /// Routes are rewritten with read-modify-write, so callers must not
    /// interleave their reads and writes.
    mu: Mutex<()>,
}

impl CaddyRouter {
    /// Returns a router for the Caddy admin endpoint, for example
    /// `http://127.0.0.1:2019`.
    pub fn new(admin_url: &str) -> Self {
        Self {
            admin_url: admin_url.trim_end_matches('/').to_owned(),
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .unwrap_or_default(),
            mu: Mutex::new(()),
        }
    }

    async fn get(&self, path: &str) -> RouterResult<Vec<u8>> {
        let response = self
            .client
            .get(format!("{}{}", self.admin_url, path))
            .send()
            .await
            .map_err(|error| CaddyError::Transport(error.to_string()))?;

        let status = response.status().as_u16();
        let body = response
            .bytes()
            .await
            .map_err(|error| CaddyError::Transport(error.to_string()))?;
        if status >= 400 {
            return Err(CaddyError::Api {
                status,
                body: String::from_utf8_lossy(&body).into_owned(),
            });
        }

        Ok(body.to_vec())
    }

    async fn send(&self, method: reqwest::Method, path: &str, payload: &Value) -> RouterResult<()> {
        let response = self
            .client
            .request(method, format!("{}{}", self.admin_url, path))
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(payload.to_string())
            .send()
            .await
            .map_err(|error| CaddyError::Transport(error.to_string()))?;

        let status = response.status().as_u16();
        let body = response
            .bytes()
            .await
            .map_err(|error| CaddyError::Transport(error.to_string()))?;
        if status >= 400 {
            return Err(CaddyError::Api {
                status,
                body: String::from_utf8_lossy(&body).into_owned(),
            });
        }

        Ok(())
    }

    /// Returns the raw route list. The boolean reports whether the route key
    /// exists at all, which decides between creating it and replacing it.
    async fn read_routes(&self) -> RouterResult<(Vec<Value>, bool)> {
        let body = match self
            .get(&format!(
                "/config/apps/http/servers/{CADDY_SERVER_ID}/routes"
            ))
            .await
        {
            Ok(body) => body,
            Err(error) if is_missing(&error) => return Ok((Vec::new(), false)),
            Err(error) => return Err(error),
        };

        let trimmed = body.trim_ascii();
        if trimmed.is_empty() || trimmed == b"null" {
            return Ok((Vec::new(), false));
        }

        let routes: Vec<Value> = serde_json::from_slice(trimmed)
            .map_err(|error| CaddyError::other(format!("read Caddy routes: {error}")))?;

        Ok((routes, true))
    }

    async fn write_routes(&self, routes: Vec<Value>, exists: bool) -> RouterResult<()> {
        self.ensure_server().await?;

        let method = if exists {
            reqwest::Method::PATCH
        } else {
            reqwest::Method::PUT
        };

        self.send(
            method,
            &format!("/config/apps/http/servers/{CADDY_SERVER_ID}/routes"),
            &Value::Array(routes),
        )
        .await
    }

    async fn ensure_server(&self) -> RouterResult<()> {
        match self
            .get(&format!("/config/apps/http/servers/{CADDY_SERVER_ID}"))
            .await
        {
            Ok(_) => return Ok(()),
            Err(error) if !is_missing(&error) => return Err(error),
            Err(_) => {}
        }

        self.send(
            reqwest::Method::PUT,
            &format!("/config/apps/http/servers/{CADDY_SERVER_ID}"),
            &json!({
                "listen": [":443"],
                "tls_connection_policies": [{}],
            }),
        )
        .await
    }

    /// Atomically replaces the hostname route with a fixed 503 or removes that
    /// response so the caller can restore the original proxy route.
    pub async fn set_suspended_route(&self, route: Route) -> RouterResult<()> {
        let _guard = self.mu.lock().await;
        let (routes, exists) = self.read_routes().await?;

        let mut updated = Vec::with_capacity(routes.len() + 1);
        let mut matched = false;
        for existing in &routes {
            let identity = route_identity_of(existing);
            let matches = hostname_of(existing) == route.hostname
                || (!route.service_id.is_empty() && identity.service_id == route.service_id)
                || (!route.upstream.is_empty() && upstream_of(existing) == route.upstream);
            if !matches {
                updated.push(existing.clone());
                continue;
            }
            matched = true;

            let mut identity_route = Route {
                hostname: hostname_of(existing),
                path: path_of(existing),
                upstream: upstream_of(existing),
                service_id: identity.service_id,
                deployment_id: identity.deployment_id,
                suspended: route.suspended,
                rewrite_to: String::new(),
            };
            if identity_route.service_id.is_empty() {
                identity_route.service_id = route.service_id.clone();
            }
            if identity_route.upstream.is_empty() {
                identity_route.upstream = route.upstream.clone();
            }
            if !route.suspended && identity_route.upstream.is_empty() {
                continue;
            }
            updated.push(caddy_route(&identity_route));
        }

        if route.suspended && !matched {
            updated.push(caddy_route(&route));
        }

        self.write_routes(updated, exists).await
    }

    /// Teaches Caddy to ask the Control Plane before issuing a certificate for a
    /// hostname.
    pub async fn configure_on_demand_tls(&self, ask_url: &str) -> RouterResult<()> {
        if ask_url.trim().is_empty() {
            return Ok(());
        }

        let _guard = self.mu.lock().await;

        let mut automation = Map::new();
        let mut exists = false;
        match self.get("/config/apps/tls/automation").await {
            Ok(body) => {
                exists = true;
                let trimmed = body.trim_ascii();
                if !trimmed.is_empty() && trimmed != b"null" {
                    automation = serde_json::from_slice(trimmed).map_err(|error| {
                        CaddyError::other(format!("read Caddy TLS automation: {error}"))
                    })?;
                }
            }
            Err(error) if !is_missing(&error) => return Err(error),
            Err(_) => {}
        }

        let mut policies = match automation.get("policies") {
            Some(Value::Array(policies)) => policies.clone(),
            _ => Vec::new(),
        };
        let mut on_demand_set = false;
        for policy in &mut policies {
            let Value::Object(entry) = policy else {
                continue;
            };
            if entry.contains_key("subjects") {
                continue;
            }
            entry.insert("on_demand".to_owned(), Value::Bool(true));
            on_demand_set = true;
            break;
        }
        if !on_demand_set {
            policies.insert(0, json!({ "on_demand": true }));
        }
        automation.insert("policies".to_owned(), Value::Array(policies));
        automation.insert(
            "on_demand".to_owned(),
            json!({ "permission": { "module": "http", "endpoint": ask_url } }),
        );

        let method = if exists {
            reqwest::Method::PATCH
        } else {
            reqwest::Method::PUT
        };
        self.send(
            method,
            "/config/apps/tls/automation",
            &Value::Object(automation),
        )
        .await
    }
}

#[async_trait]
impl Router for CaddyRouter {
    async fn put_route(&self, route: Route) -> RouterResult<()> {
        if route.hostname.is_empty() || route.upstream.is_empty() {
            return Err(CaddyError::other("route needs a hostname and an upstream"));
        }

        let _guard = self.mu.lock().await;
        let (routes, exists) = self.read_routes().await?;

        let mut updated = Vec::with_capacity(routes.len() + 1);
        updated.push(caddy_route(&route));
        for existing in routes {
            if same_route_target(&existing, &route) {
                continue;
            }
            updated.push(existing);
        }

        self.write_routes(order_routes(updated), exists).await
    }

    async fn delete_route(&self, hostname: &str) -> RouterResult<()> {
        let _guard = self.mu.lock().await;
        let (routes, exists) = self.read_routes().await?;
        if !exists {
            return Ok(());
        }

        let mut remaining = Vec::with_capacity(routes.len());
        for existing in &routes {
            if hostname_of(existing) == hostname {
                continue;
            }
            remaining.push(existing.clone());
        }

        if remaining.len() == routes.len() {
            return Ok(());
        }

        self.write_routes(remaining, true).await
    }

    async fn list_routes(&self) -> RouterResult<Vec<Route>> {
        let _guard = self.mu.lock().await;
        let (raw, _) = self.read_routes().await?;

        let mut routes = Vec::with_capacity(raw.len());
        for entry in &raw {
            let hostname = hostname_of(entry);
            if hostname.is_empty() {
                continue;
            }

            routes.push(Route {
                hostname,
                path: path_of(entry),
                upstream: upstream_of(entry),
                suspended: is_suspension_route(entry),
                service_id: service_id_of(entry),
                deployment_id: deployment_id_of(entry),
                rewrite_to: String::new(),
            });
        }

        Ok(routes)
    }

    async fn set_suspended_route(&self, route: Route) -> RouterResult<()> {
        CaddyRouter::set_suspended_route(self, route).await
    }
}

/// Joins the Caddy container to a Project network so it can resolve the
/// `svc-...` alias of every Service in that Project.
pub struct CaddyAttacher {
    docker: Arc<dyn Docker>,
    container: String,
}

impl CaddyAttacher {
    pub fn new(docker: Arc<dyn Docker>, container: &str) -> Self {
        Self {
            docker,
            container: if container.is_empty() {
                "stealth-caddy".to_owned()
            } else {
                container.to_owned()
            },
        }
    }
}

#[async_trait]
impl NetworkAttacher for CaddyAttacher {
    async fn join_project_network(&self, network: &str) -> RouterResult<()> {
        let info = self
            .docker
            .inspect_container(&self.container)
            .await
            .map_err(|error| {
                CaddyError::other(format!(
                    "find the Caddy container {:?}: {error}",
                    self.container
                ))
            })?;
        if info.on_network(network) {
            return Ok(());
        }

        self.docker
            .connect_network(network, &info.id, &self.container)
            .await
            .map_err(|error| CaddyError::other(error.to_string()))
    }
}

fn caddy_route(route: &Route) -> Value {
    let route_id = encode_route_id(route);
    if route.suspended {
        return json!({
            "@id": route_id,
            "match": [{ "host": [route.hostname] }],
            "handle": [{
                "handler": "static_response",
                "status_code": 503,
                "body": "Service suspended by the platform administrator.\n",
            }],
            "terminal": true,
        });
    }

    let mut matched = Map::new();
    matched.insert("host".to_owned(), json!([route.hostname]));
    if !route.path.is_empty() {
        matched.insert("path".to_owned(), json!([route.path]));
    }

    let mut handlers = Vec::with_capacity(2);
    if !route.rewrite_to.is_empty() {
        handlers.push(json!({
            "handler": "rewrite",
            "uri": route.rewrite_to,
        }));
    }
    handlers.push(json!({
        "handler": "reverse_proxy",
        "upstreams": [{ "dial": route.upstream }],
        "headers": {
            "request": {
                "set": {
                    "X-Forwarded-Host": ["{http.request.host}"],
                    "X-Real-IP": ["{http.request.remote.host}"],
                    "X-Forwarded-For": ["{http.request.remote.host}"],
                },
            },
        },
    }));

    json!({
        "@id": route_id,
        "match": [matched],
        "handle": handlers,
        "terminal": true,
    })
}

fn same_route_target(existing: &Value, route: &Route) -> bool {
    hostname_of(existing) == route.hostname && path_of(existing) == route.path
}

/// Makes path-scoped routes precede whole-hostname routes, otherwise a terminal
/// whole-host route would shadow the narrower one behind it.
fn order_routes(routes: Vec<Value>) -> Vec<Value> {
    let mut ordered = Vec::with_capacity(routes.len());
    let mut wide = Vec::new();
    for route in routes {
        if path_of(&route).is_empty() {
            wide.push(route);
            continue;
        }
        ordered.push(route);
    }
    ordered.extend(wide);

    ordered
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct RouteIdentity {
    #[serde(rename = "s", default)]
    service_id: String,
    #[serde(rename = "d", default)]
    deployment_id: String,
    #[serde(rename = "h", default)]
    hostname: String,
    #[serde(rename = "u", default)]
    upstream: String,
    #[serde(rename = "p", default, skip_serializing_if = "String::is_empty")]
    path: String,
}

fn encode_route_id(route: &Route) -> String {
    let identity = RouteIdentity {
        service_id: route.service_id.clone(),
        deployment_id: route.deployment_id.clone(),
        hostname: route.hostname.clone(),
        upstream: route.upstream.clone(),
        path: route.path.clone(),
    };
    let encoded = serde_json::to_vec(&identity).unwrap_or_default();

    format!(
        "stealth-{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(encoded)
    )
}

fn route_identity_of(route: &Value) -> RouteIdentity {
    let Some(id) = route.get("@id").and_then(Value::as_str) else {
        return RouteIdentity::default();
    };
    let encoded = id.strip_prefix("stealth-").unwrap_or(id);
    let Ok(data) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(encoded) else {
        return RouteIdentity::default();
    };
    serde_json::from_slice(&data).unwrap_or_default()
}

fn service_id_of(route: &Value) -> String {
    route_identity_of(route).service_id
}

fn deployment_id_of(route: &Value) -> String {
    route_identity_of(route).deployment_id
}

fn is_suspension_route(route: &Value) -> bool {
    let Some(first) = route
        .get("handle")
        .and_then(Value::as_array)
        .and_then(|handlers| handlers.first())
    else {
        return false;
    };

    first.get("handler").and_then(Value::as_str) == Some("static_response")
        && first.get("status_code").and_then(Value::as_i64) == Some(503)
}

fn hostname_of(route: &Value) -> String {
    route
        .get("match")
        .and_then(Value::as_array)
        .and_then(|matched| matched.first())
        .and_then(|first| first.get("host"))
        .and_then(Value::as_array)
        .and_then(|hosts| hosts.first())
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn path_of(route: &Value) -> String {
    route
        .get("match")
        .and_then(Value::as_array)
        .and_then(|matched| matched.first())
        .and_then(|first| first.get("path"))
        .and_then(Value::as_array)
        .and_then(|paths| paths.first())
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn upstream_of(route: &Value) -> String {
    route
        .get("handle")
        .and_then(Value::as_array)
        .and_then(|handlers| handlers.first())
        .and_then(|first| first.get("upstreams"))
        .and_then(Value::as_array)
        .and_then(|upstreams| upstreams.first())
        .and_then(|upstream| upstream.get("dial"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// Caddy answers 404 for an unknown object id and 400 for a path traversal into
/// a missing key.
pub fn is_missing(error: &CaddyError) -> bool {
    match error {
        CaddyError::Api { status, body } => {
            *status == 404 || (*status == 400 && body.contains("invalid traversal path"))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_and_decodes_route_identity() {
        let route = Route {
            hostname: "example.test".to_owned(),
            path: "/_sso*".to_owned(),
            upstream: "svc-1:3000".to_owned(),
            service_id: "service-1".to_owned(),
            deployment_id: "deployment-1".to_owned(),
            ..Route::default()
        };
        let encoded = caddy_route(&route);
        let identity = route_identity_of(&encoded);
        assert_eq!(identity.hostname, "example.test");
        assert_eq!(identity.path, "/_sso*");
    }

    #[test]
    fn orders_path_routes_first() {
        let wide = json!({"match": [{"host": ["a.test"]}], "handle": [{"handler": "static_response", "status_code": 503}]});
        let narrow = json!({"match": [{"host": ["a.test"], "path": ["/_sso*"]}], "handle": [{"handler": "static_response", "status_code": 503}]});
        let ordered = order_routes(vec![wide.clone(), narrow.clone()]);
        assert_eq!(ordered[0], narrow);
        assert_eq!(ordered[1], wide);
    }
}
