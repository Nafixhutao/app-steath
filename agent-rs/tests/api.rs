use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use http_body_util::BodyExt;
use serde_json::Value;
use stealth_agent::api::{AppState, router};
use stealth_agent::build;
use stealth_agent::exec::{Error as ExecError, Executor, Options};
use stealth_agent::hostmetrics::Collector;
use stealth_agent::node::NodeInfo;
use stealth_agent::scanner::Scanner;
use tower::ServiceExt;

struct FakeExecutor;

#[async_trait]
impl Executor for FakeExecutor {
    async fn stream(
        &self,
        _options: Options,
        on_line: &mut (dyn FnMut(String) + Send),
    ) -> Result<(), ExecError> {
        on_line("fake output".to_owned());
        Ok(())
    }

    async fn output(&self, _options: Options) -> Result<String, ExecError> {
        Ok("27.0.0".to_owned())
    }

    async fn output_to_file(
        &self,
        _options: Options,
        _path: &std::path::Path,
    ) -> Result<(), ExecError> {
        Ok(())
    }

    async fn run_file(&self, _options: Options, _path: &std::path::Path) -> Result<(), ExecError> {
        Ok(())
    }
}

fn app() -> Router {
    let executor: Arc<dyn Executor> = Arc::new(FakeExecutor);
    let work_root =
        std::env::temp_dir().join(format!("stealth-agent-test-{}", uuid::Uuid::new_v4()));
    let state = AppState {
        token: Arc::from("secret"),
        builds: Arc::new(build::Manager::new(
            work_root.join("builds"),
            executor.clone(),
        )),
        node: Arc::new(NodeInfo::new("node-1", executor.clone())),
        runtime: None,
        scanner: Some(Arc::new(Scanner::new(work_root.join("scans"), executor))),
        host_metrics: Some(Arc::new(Collector::new(Duration::from_secs(5), 10, "/"))),
    };

    router(state)
}

async fn call(
    app: &Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<&str>,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    if body.is_some() {
        request = request.header(header::CONTENT_TYPE, "application/json");
    }
    let request = request
        .body(Body::from(body.unwrap_or_default().to_owned()))
        .expect("request");

    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, value)
}

#[tokio::test]
async fn health_requires_the_bearer_token() {
    let app = app();

    let (status, body) = call(&app, "GET", "/v1/health", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["code"], "unauthorized");
    assert_eq!(body["error"], "Missing or invalid token.");

    let (status, body) = call(&app, "GET", "/v1/health", Some("secret"), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "ok");
}

#[tokio::test]
async fn node_reports_docker_capacity() {
    let app = app();

    let (status, body) = call(&app, "GET", "/v1/node", Some("secret"), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["name"], "node-1");
    assert_eq!(body["status"], "ok");
    assert_eq!(body["dockerVersion"], "27.0.0");
    assert_eq!(body["buildkitAvailable"], true);
}

#[tokio::test]
async fn host_metrics_returns_a_snapshot() {
    let app = app();

    let (status, body) = call(&app, "GET", "/v1/host-metrics", Some("secret"), None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["current"]["capturedAt"].is_string());
    assert!(body["history"].is_array());
}

#[tokio::test]
async fn runtime_routes_refuse_until_a_runtime_is_wired() {
    let app = app();

    let (status, body) = call(&app, "GET", "/v1/usage", Some("secret"), None).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "runtime_unavailable");
}

#[tokio::test]
async fn a_service_is_absent_without_a_runtime() {
    let app = app();

    let (status, body) = call(&app, "GET", "/v1/services/service-1", Some("secret"), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["serviceId"], "service-1");
    assert_eq!(body["status"], "absent");
}

#[tokio::test]
async fn unknown_builds_are_not_found() {
    let app = app();

    let (status, body) = call(&app, "GET", "/v1/builds/missing", Some("secret"), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "build_not_found");

    let (status, body) = call(&app, "GET", "/v1/builds/missing/logs", Some("secret"), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "build_not_found");
}

#[tokio::test]
async fn an_incomplete_build_request_is_rejected() {
    let app = app();

    let (status, body) = call(&app, "POST", "/v1/builds", Some("secret"), Some("{}")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "invalid_build_request");
    assert_eq!(body["error"], "invalid build request: buildId is required");
}

#[tokio::test]
async fn an_invalid_body_uses_the_contract_envelope() {
    let app = app();

    let (status, body) = call(&app, "POST", "/v1/builds", Some("secret"), Some("{")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "invalid_body");
    assert_eq!(body["error"], "The Build request is not valid JSON.");
}

#[tokio::test]
async fn a_scan_needs_both_fields() {
    let app = app();

    let (status, body) = call(
        &app,
        "POST",
        "/v1/scans",
        Some("secret"),
        Some(r#"{"deploymentId":"","imageRef":""}"#),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "invalid_scan_request");
    assert_eq!(body["error"], "deploymentId and imageRef are required.");
}
