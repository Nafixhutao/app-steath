//! Process entry point: read the environment, start the background loops, and
//! serve the versioned API.

use std::sync::Arc;
use std::time::Duration;

use stealth_agent::api::{AppState, router};
use stealth_agent::build;
use stealth_agent::config::{
    Config, HEARTBEAT_INTERVAL, RECONCILE_TIMEOUT, VOLUME_ENFORCE_INTERVAL,
};
use stealth_agent::exec::{Executor, SystemExecutor};
use stealth_agent::heartbeat::Sender;
use stealth_agent::hostmetrics::Collector;
use stealth_agent::node::NodeInfo;
use stealth_agent::runtime::SharedRuntime;
use stealth_agent::scanner::Scanner;
use stealth_agent::util::{caddy_ask_url, control_plane_upstream};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config = Config::from_env()?;
    tokio::fs::create_dir_all(&config.work_root).await?;

    let executor: Arc<dyn Executor> = Arc::new(SystemExecutor);
    let node = Arc::new(NodeInfo::new(&config.name, executor.clone()));
    let builds = Arc::new(build::Manager::new(
        config.work_root.join("builds"),
        executor.clone(),
    ));

    let mut scanner = Scanner::new(config.work_root.join("scans"), executor.clone());
    scanner.set_trivy_bin(config.trivy_bin.as_deref());
    scanner.set_clamav_bin(config.clamav_bin.as_deref());

    let host_metrics = Arc::new(Collector::new(
        Duration::from_secs(5),
        720,
        &config.work_root.to_string_lossy(),
    ));
    tokio::spawn(host_metrics.clone().run());

    if let Some(control_plane_url) = config.control_plane_url.clone() {
        let sender = Sender::new(
            &control_plane_url,
            config.token.clone(),
            HEARTBEAT_INTERVAL,
            node.clone(),
        );
        tokio::spawn(sender.run());
        tracing::info!("heartbeat enabled for {control_plane_url}");
    } else {
        tracing::info!("CONTROL_PLANE_URL is unset; heartbeat disabled");
    }

    let runtime: Option<SharedRuntime> = if config.runtime_enabled {
        // Caddy asks the Control Plane before it issues a certificate. The
        // endpoint runs inside the Caddy container, so a loopback Control Plane
        // URL is rewritten to the host gateway the container can reach.
        let caddy_router = Arc::new(stealth_agent::runtime::caddy::CaddyRouter::new(
            &config.caddy_admin_url,
        ));
        if let Some(control_plane_url) = config.control_plane_url.as_deref() {
            let ask_url = caddy_ask_url(control_plane_url, &config.ask_token);
            if let Err(error) = caddy_router.configure_on_demand_tls(&ask_url).await {
                tracing::warn!("caddy on-demand TLS: {error}");
            }
        }

        let mut manager = stealth_agent::runtime::manager::build(
            executor.clone(),
            &config.work_root,
            caddy_router,
            config
                .caddy_container_name
                .as_deref()
                .unwrap_or("stealth-caddy"),
        );
        manager.set_database_server_passwords(
            config.mysql_root_password.as_deref().unwrap_or_default(),
            config.postgres_password.as_deref().unwrap_or_default(),
        );
        manager
            .set_storage_credentials(
                config.minio_root_user.as_deref().unwrap_or_default(),
                config.minio_root_password.as_deref().unwrap_or_default(),
            )
            .await;
        if let Some(domain) = config.platform_domain.as_deref() {
            manager.set_storage_hostname(&format!("s3.{domain}")).await;
        }
        if let Some(control_plane_url) = config.control_plane_url.as_deref() {
            manager.set_php_my_admin_upstream(&control_plane_upstream(control_plane_url));
        }

        let manager = Arc::new(manager);

        // Reconcile before serving so containers that outlived the agent get
        // their network alias and route back. A failure is logged, not fatal.
        let startup = manager.clone();
        tokio::spawn(async move {
            let maintenance = async {
                if let Err(error) = startup.reconcile().await {
                    tracing::warn!("reconcile services: {error}");
                }
                if let Err(error) = startup.ensure_storage_route().await {
                    tracing::warn!("reconcile storage route: {error}");
                }
                match startup.cleanup().await {
                    Ok(report) => tracing::info!(
                        containers = report.containers_removed,
                        images = report.images_removed,
                        volumes = report.volumes_removed,
                        cache_pruned = report.cache_pruned,
                        "cleanup finished"
                    ),
                    Err(error) => tracing::warn!("cleanup: {error}"),
                }
            };

            if tokio::time::timeout(RECONCILE_TIMEOUT, maintenance)
                .await
                .is_err()
            {
                tracing::warn!("startup maintenance timed out");
            }
        });

        // Docker cannot quota a Volume on the local driver, so the agent
        // measures the Volumes of running Services and stops a container that
        // grew past its limit, then locks over-quota Database roles.
        let enforcement = manager.clone();
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(VOLUME_ENFORCE_INTERVAL);
            ticker.tick().await;
            loop {
                ticker.tick().await;
                let work = async {
                    match enforcement.enforce_volumes().await {
                        Ok(stopped) if stopped > 0 => {
                            tracing::warn!(stopped, "stopped over-quota container(s)");
                        }
                        Err(error) => {
                            tracing::warn!("volume enforcement: {error}");
                            return;
                        }
                        _ => {}
                    }
                    match enforcement.enforce_databases().await {
                        Ok(locked) if locked > 0 => {
                            tracing::warn!(locked, "locked over-quota Database role(s)")
                        }
                        Err(error) => tracing::warn!("database enforcement: {error}"),
                        _ => {}
                    }
                };
                let _ = tokio::time::timeout(RECONCILE_TIMEOUT, work).await;
            }
        });

        Some(manager as SharedRuntime)
    } else {
        tracing::warn!("AGENT_RUNTIME_ENABLED is unset; serving the API without a Docker runtime");
        None
    };

    let state = AppState {
        token: Arc::from(config.token.clone()),
        builds,
        node,
        runtime,
        scanner: Some(Arc::new(scanner)),
        host_metrics: Some(host_metrics),
    };

    let listener = tokio::net::TcpListener::bind(config.address).await?;
    tracing::info!(
        "node agent {} listening on {} with work root {}",
        config.name,
        config.address,
        config.work_root.display()
    );

    axum::serve(listener, router(state)).await?;
    Ok(())
}
