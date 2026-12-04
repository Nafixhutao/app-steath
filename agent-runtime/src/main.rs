#![recursion_limit = "512"]

mod api;
mod app_server;
mod auth;
mod config;
mod events;
mod session;
mod workspace;

use std::{sync::Arc, time::Duration};

use tokio::net::TcpListener;

use crate::{config::Config, session::Registry, workspace::WorkspaceManager};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    pub registry: Registry,
}

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("agent-runtime: {error}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let config = Config::from_env()?;
    config.ensure_dirs().await?;
    config.prepare_codex_home().await?;

    let workspace = WorkspaceManager {
        workspaces_dir: config.workspaces_dir.clone(),
        repos_dir: config.repos_dir.clone(),
        timeout: Duration::from_secs(30),
    };
    let registry = Registry::load(config.clone(), workspace).await;

    let state = AppState {
        config: Arc::new(config.clone()),
        registry,
    };

    let app = api::router(state.clone());
    let listener = TcpListener::bind(&config.listen)
        .await
        .map_err(|error| format!("bind {}: {error}", config.listen))?;

    eprintln!(
        "agent-runtime: listening on {} (codex: {}, sessions: {})",
        config.listen,
        state.registry.codex_version(),
        state.registry.session_count()
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .map_err(|error| format!("server failed: {error}"))
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}
