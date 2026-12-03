//! The container operations the runtime needs, implemented by shelling out to
//! the Docker CLI through the `Executor` seam.
//!
//! This is a faithful port of `agent/internal/runtime/docker.go`. The trait keeps
//! the manager testable with a fake, and the CLI implementation is the only piece
//! that talks to the host's Docker daemon.

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use async_trait::async_trait;
use base64::Engine;
use serde::Deserialize;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use crate::exec::{Error as ExecError, Executor, Options};

use super::{VolumeMount, format_age, restore_staging_name, restore_temp_database_name};

// Labels the Node Agent puts on every container it owns. Reconcile reads these
// back after a restart, so the platform can rebuild its view without a database
// on the node.
pub const LABEL_TYPE: &str = "stealth.type";
pub const LABEL_ORGANIZATION_ID: &str = "stealth.organizationId";
pub const LABEL_PROJECT_ID: &str = "stealth.projectId";
pub const LABEL_SERVICE_ID: &str = "stealth.serviceId";
pub const LABEL_DEPLOYMENT_ID: &str = "stealth.deploymentId";
pub const LABEL_HOSTNAME: &str = "stealth.hostname";
pub const LABEL_PORT: &str = "stealth.port";
pub const LABEL_ALIAS: &str = "stealth.alias";

pub const LABEL_VOLUME_NAME: &str = "stealth.volumeName";
pub const LABEL_VOLUME_PATH: &str = "stealth.volumePath";
pub const LABEL_VOLUME_SIZE_MB: &str = "stealth.volumeSizeMb";

pub const LABEL_DATABASE_ID: &str = "stealth.databaseId";
pub const LABEL_DATABASE_ENGINE: &str = "stealth.databaseEngine";
pub const LABEL_DATABASE_NAME: &str = "stealth.databaseName";
pub const LABEL_DATABASE_USERNAME: &str = "stealth.databaseUsername";
pub const LABEL_DATABASE_STORAGE_MB: &str = "stealth.databaseStorageMb";
pub const LABEL_DATABASE_PROXY_PORT: &str = "stealth.databaseProxyPort";
pub const LABEL_DATABASE_PROXY_ALLOWLIST: &str = "stealth.databaseProxyAllowlist";

pub const RESOURCE_TYPE_SERVICE: &str = "service";
pub const RESOURCE_TYPE_VOLUME: &str = "volume";
pub const RESOURCE_TYPE_DATABASE: &str = "database";
pub const RESOURCE_TYPE_DATABASE_PHP_MY_ADMIN: &str = "database-phpmyadmin";
pub const RESOURCE_TYPE_DATABASE_PROXY: &str = "database-proxy";

pub const LOG_RETENTION: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// One Service container the agent wants running.
#[derive(Debug, Clone, Default)]
pub struct ContainerSpec {
    /// Docker container name.
    pub name: String,
    pub network: String,
    pub network_alias: String,
    pub image: String,
    pub port: i32,
    pub cpu: f64,
    pub memory_mb: i64,
    /// Overrides the image's default user. The Database runs as the `postgres`
    /// user so its entrypoint never needs root capabilities.
    pub user: String,
    pub capabilities: Vec<String>,
    pub entrypoint: String,
    pub command: Vec<String>,
    pub environment: HashMap<String, String>,
    pub published_port: i32,
    pub volume: Option<VolumeMount>,
    pub labels: HashMap<String, String>,
    pub read_only_root: bool,
}

/// One file the agent writes into a named Volume before starting a container.
#[derive(Debug, Clone)]
pub struct VolumeFile {
    pub name: String,
    pub content: String,
    pub mode: u32,
    pub owner: String,
}

/// A Volume the agent should create or adopt.
#[derive(Debug, Clone, Default)]
pub struct VolumeSpec {
    pub name: String,
    pub size_mb: i32,
    pub labels: HashMap<String, String>,
}

/// A Volume the agent knows about, with the labels it was created with.
#[derive(Debug, Clone, Default)]
pub struct VolumeInfo {
    pub name: String,
    pub labels: HashMap<String, String>,
}

/// What the agent needs to know about a container.
#[derive(Debug, Clone, Default)]
pub struct ContainerInfo {
    pub id: String,
    pub name: String,
    pub state: String,
    pub image: String,
    pub labels: HashMap<String, String>,
    pub networks: Vec<String>,
    pub restart_count: i64,
    pub restarting: bool,
    pub restart_policy: String,
    pub published_ports: Vec<i32>,
}

impl ContainerInfo {
    pub fn running(&self) -> bool {
        self.state == "running"
    }

    pub fn on_network(&self, name: &str) -> bool {
        self.networks.iter().any(|network| network == name)
    }
}

/// Live resource usage Docker reports for one container. CPU is in vCPU, so
/// 0.25 means a quarter of one core.
#[derive(Debug, Clone, Copy, Default)]
pub struct ContainerStats {
    pub cpu_usage: f64,
    pub memory_usage_mb: i64,
}

/// One local image the cleanup considers.
#[derive(Debug, Clone, Default)]
pub struct ImageInfo {
    pub id: String,
    pub reference: String,
    pub created_at: Option<OffsetDateTime>,
}

#[derive(Debug, Clone, thiserror::Error)]
#[error("{0}")]
pub struct DockerError(pub String);

impl DockerError {
    fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl From<ExecError> for DockerError {
    fn from(error: ExecError) -> Self {
        Self(error.to_string())
    }
}

pub type DockerResult<T> = Result<T, DockerError>;

/// The container operations the runtime needs. The CLI implementation is used in
/// production and the tests substitute a fake for the manager tests.
#[async_trait]
pub trait Docker: Send + Sync {
    async fn ensure_network(&self, name: &str) -> DockerResult<()>;
    async fn create_container(&self, spec: ContainerSpec) -> DockerResult<String>;
    async fn inspect_container(&self, name: &str) -> DockerResult<ContainerInfo>;
    async fn list_containers(
        &self,
        labels: Option<&HashMap<String, String>>,
    ) -> DockerResult<Vec<ContainerInfo>>;
    async fn connect_network(
        &self,
        network: &str,
        container_id: &str,
        alias: &str,
    ) -> DockerResult<()>;
    async fn stop_container(&self, container_id: &str) -> DockerResult<()>;
    async fn start_container(&self, container_id: &str) -> DockerResult<()>;
    async fn restart_container(&self, container_id: &str) -> DockerResult<()>;
    async fn set_restart_policy(&self, container_id: &str, policy: &str) -> DockerResult<()>;
    async fn remove_container(&self, container_id: &str, force: bool) -> DockerResult<()>;
    async fn rename_container(&self, container_id: &str, name: &str) -> DockerResult<()>;
    async fn probe(&self, target_container_id: &str, script: &str) -> DockerResult<()>;
    /// Streams the container's combined output. Each line is reported with the
    /// time the container wrote it.
    async fn logs(
        &self,
        container_id: &str,
        tail: i32,
        follow: bool,
        on_line: &mut (dyn FnMut(OffsetDateTime, String) + Send),
    ) -> DockerResult<()>;
    async fn remove_image(&self, image_ref: &str) -> DockerResult<()>;
    async fn list_images(&self, repository_prefix: &str) -> DockerResult<Vec<ImageInfo>>;
    async fn prune_build_cache(&self, older_than: Duration) -> DockerResult<()>;
    async fn ensure_volume(&self, spec: VolumeSpec) -> DockerResult<()>;
    async fn volume_usage(&self, name: &str) -> DockerResult<(i64, bool)>;
    async fn container_stats(&self, container_id: &str) -> DockerResult<ContainerStats>;
    async fn dump_database(
        &self,
        container_name: &str,
        database_name: &str,
        username: &str,
        engine: &str,
        dest_path: &Path,
    ) -> DockerResult<()>;
    async fn archive_volume(&self, volume_name: &str, dest_path: &Path) -> DockerResult<()>;
    async fn restore_database(
        &self,
        container_name: &str,
        database_name: &str,
        username: &str,
        engine: &str,
        src_path: &Path,
    ) -> DockerResult<()>;
    async fn restore_volume(&self, volume_name: &str, src_path: &Path) -> DockerResult<()>;
    async fn remove_volume(&self, name: &str) -> DockerResult<bool>;
    async fn list_volumes(
        &self,
        labels: Option<&HashMap<String, String>>,
    ) -> DockerResult<Vec<VolumeInfo>>;
    async fn write_volume_files(&self, volume_name: &str, files: &[VolumeFile])
    -> DockerResult<()>;
    async fn exec(
        &self,
        container_id: &str,
        command: &[String],
        stdin: &str,
    ) -> DockerResult<String>;
}

/// Implements `Docker` by shelling out to the docker CLI.
pub struct CliDocker {
    runner: std::sync::Arc<dyn Executor>,
    /// Must provide `nc` and `wget`; BusyBox is small and already present.
    probe_image: String,
}

impl CliDocker {
    pub fn new(runner: std::sync::Arc<dyn Executor>, probe_image: &str) -> Self {
        Self {
            runner,
            probe_image: if probe_image.is_empty() {
                "busybox:1.36".to_owned()
            } else {
                probe_image.to_owned()
            },
        }
    }

    fn docker(args: Vec<String>) -> Options {
        Options::new("docker").args(args)
    }

    async fn output(&self, args: Vec<String>) -> DockerResult<String> {
        Ok(self.runner.output(Self::docker(args)).await?)
    }
}

#[async_trait]
impl Docker for CliDocker {
    async fn ensure_network(&self, name: &str) -> DockerResult<()> {
        let inspected = self
            .output(vec![
                "network".to_owned(),
                "inspect".to_owned(),
                name.to_owned(),
                "--format".to_owned(),
                "{{.Name}}".to_owned(),
            ])
            .await;
        if inspected.is_ok() {
            return Ok(());
        }

        self.output(vec![
            "network".to_owned(),
            "create".to_owned(),
            name.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn create_container(&self, spec: ContainerSpec) -> DockerResult<String> {
        let mut args = vec![
            "run".to_owned(),
            "--detach".to_owned(),
            "--name".to_owned(),
            spec.name.clone(),
            "--network".to_owned(),
            spec.network.clone(),
            "--network-alias".to_owned(),
            spec.network_alias.clone(),
            "--cpus".to_owned(),
            format_cpu(spec.cpu),
            "--memory".to_owned(),
            format!("{}m", spec.memory_mb),
            "--memory-swap".to_owned(),
            format!("{}m", spec.memory_mb),
            "--pids-limit".to_owned(),
            "256".to_owned(),
            "--cap-drop".to_owned(),
            "ALL".to_owned(),
            "--security-opt".to_owned(),
            "no-new-privileges".to_owned(),
            "--restart".to_owned(),
            "no".to_owned(),
            "--log-driver".to_owned(),
            "local".to_owned(),
            "--log-opt".to_owned(),
            "max-size=10m".to_owned(),
            "--log-opt".to_owned(),
            "max-file=5".to_owned(),
            "--expose".to_owned(),
            spec.port.to_string(),
        ];

        for capability in &spec.capabilities {
            args.push("--cap-add".to_owned());
            args.push(capability.clone());
        }
        if spec.published_port > 0 {
            args.push("--publish".to_owned());
            args.push(format!("{}:{}", spec.published_port, spec.port));
        }
        if !spec.entrypoint.is_empty() {
            args.push("--entrypoint".to_owned());
            args.push(spec.entrypoint.clone());
        }
        if !spec.user.is_empty() {
            args.push("--user".to_owned());
            args.push(spec.user.clone());
        }
        if spec.read_only_root {
            args.push("--read-only".to_owned());
            args.push("--tmpfs".to_owned());
            args.push("/tmp:rw,noexec,nosuid,size=64m".to_owned());
        }
        if let Some(volume) = &spec.volume {
            args.push("--mount".to_owned());
            args.push(format!(
                "type=volume,source={},target={}",
                volume.name, volume.mount_path
            ));
        }
        for (key, value) in sorted_pairs(&spec.labels) {
            args.push("--label".to_owned());
            args.push(format!("{key}={value}"));
        }
        for (key, value) in sorted_pairs(&spec.environment) {
            args.push("--env".to_owned());
            args.push(format!("{key}={value}"));
        }
        args.push(spec.image.clone());
        args.extend(spec.command.clone());

        match self.output(args).await {
            Ok(output) => Ok(output.trim().to_owned()),
            Err(error) => Err(DockerError::new(redact_environment(
                &error.to_string(),
                &spec.environment,
            ))),
        }
    }

    async fn inspect_container(&self, name: &str) -> DockerResult<ContainerInfo> {
        let output = self
            .output(vec![
                "inspect".to_owned(),
                name.to_owned(),
                "--format".to_owned(),
                "{{json .}}".to_owned(),
            ])
            .await?;

        let raw: RawContainer = serde_json::from_str(&output)
            .map_err(|error| DockerError::new(format!("read container inspect output: {error}")))?;

        let mut info = ContainerInfo {
            id: raw.id,
            name: raw.name.trim_start_matches('/').to_owned(),
            state: raw.state.status,
            image: raw.config.image,
            labels: raw.config.labels,
            restart_count: raw.restart_count,
            restarting: raw.state.restarting,
            restart_policy: raw.host_config.restart_policy.name,
            ..ContainerInfo::default()
        };
        info.networks = raw.network_settings.networks.into_keys().collect();
        info.networks.sort();
        for bindings in raw.network_settings.ports.into_values().flatten() {
            for binding in bindings {
                if let Ok(port) = binding.host_port.parse::<i32>() {
                    if port > 0 {
                        info.published_ports.push(port);
                    }
                }
            }
        }
        info.published_ports.sort_unstable();

        Ok(info)
    }

    async fn list_containers(
        &self,
        labels: Option<&HashMap<String, String>>,
    ) -> DockerResult<Vec<ContainerInfo>> {
        let mut args = vec![
            "ps".to_owned(),
            "--all".to_owned(),
            "--format".to_owned(),
            "{{.ID}}".to_owned(),
        ];
        if let Some(labels) = labels {
            for (key, value) in sorted_pairs(labels) {
                args.push("--filter".to_owned());
                args.push(format!("label={key}={value}"));
            }
        }

        let output = self.output(args).await?;

        let mut containers = Vec::new();
        for id in output.split_whitespace() {
            if let Ok(info) = self.inspect_container(id).await {
                containers.push(info);
            }
        }

        Ok(containers)
    }

    async fn connect_network(
        &self,
        network: &str,
        container_id: &str,
        alias: &str,
    ) -> DockerResult<()> {
        self.output(vec![
            "network".to_owned(),
            "connect".to_owned(),
            "--alias".to_owned(),
            alias.to_owned(),
            network.to_owned(),
            container_id.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn stop_container(&self, container_id: &str) -> DockerResult<()> {
        self.output(vec![
            "stop".to_owned(),
            "--time".to_owned(),
            "10".to_owned(),
            container_id.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn start_container(&self, container_id: &str) -> DockerResult<()> {
        self.output(vec!["start".to_owned(), container_id.to_owned()])
            .await?;

        Ok(())
    }

    async fn restart_container(&self, container_id: &str) -> DockerResult<()> {
        self.output(vec![
            "restart".to_owned(),
            "--time".to_owned(),
            "10".to_owned(),
            container_id.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn set_restart_policy(&self, container_id: &str, policy: &str) -> DockerResult<()> {
        self.output(vec![
            "update".to_owned(),
            "--restart".to_owned(),
            policy.to_owned(),
            container_id.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn remove_container(&self, container_id: &str, force: bool) -> DockerResult<()> {
        let mut args = vec!["rm".to_owned()];
        if force {
            args.push("--force".to_owned());
        }
        args.push(container_id.to_owned());

        self.output(args).await?;

        Ok(())
    }

    async fn rename_container(&self, container_id: &str, name: &str) -> DockerResult<()> {
        self.output(vec![
            "rename".to_owned(),
            container_id.to_owned(),
            name.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn probe(&self, target_container_id: &str, script: &str) -> DockerResult<()> {
        self.output(vec![
            "run".to_owned(),
            "--rm".to_owned(),
            "--network".to_owned(),
            format!("container:{target_container_id}"),
            "--entrypoint".to_owned(),
            "/bin/sh".to_owned(),
            self.probe_image.clone(),
            "-c".to_owned(),
            script.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn logs(
        &self,
        container_id: &str,
        tail: i32,
        follow: bool,
        on_line: &mut (dyn FnMut(OffsetDateTime, String) + Send),
    ) -> DockerResult<()> {
        let mut args = vec![
            "logs".to_owned(),
            "--timestamps".to_owned(),
            "--since".to_owned(),
            format_age(LOG_RETENTION),
            "--tail".to_owned(),
            tail.to_string(),
        ];
        if follow {
            args.push("--follow".to_owned());
        }
        args.push(container_id.to_owned());

        let mut callback = |line: String| {
            let (written_at, message) = split_timestamp(&line);
            on_line(written_at, message);
        };
        self.runner
            .stream(Self::docker(args), &mut callback)
            .await?;

        Ok(())
    }

    async fn remove_image(&self, image_ref: &str) -> DockerResult<()> {
        self.output(vec![
            "image".to_owned(),
            "rm".to_owned(),
            image_ref.to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn list_images(&self, repository_prefix: &str) -> DockerResult<Vec<ImageInfo>> {
        let output = self
            .output(vec![
                "image".to_owned(),
                "ls".to_owned(),
                "--filter".to_owned(),
                format!("reference={repository_prefix}*"),
                "--format".to_owned(),
                "{{.Repository}}:{{.Tag}}\t{{.CreatedAt}}".to_owned(),
            ])
            .await?;

        let mut images = Vec::new();
        for line in output.trim().split('\n') {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }

            let Some((reference, created_at)) = line.split_once('\t') else {
                continue;
            };
            if reference.contains("<none>") {
                continue;
            }

            images.push(ImageInfo {
                reference: reference.to_owned(),
                created_at: parse_docker_created_at(created_at),
                ..ImageInfo::default()
            });
        }

        images.sort_by_key(|left| left.created_at);

        Ok(images)
    }

    async fn prune_build_cache(&self, older_than: Duration) -> DockerResult<()> {
        let options = Self::docker(vec![
            "buildx".to_owned(),
            "prune".to_owned(),
            "--force".to_owned(),
            "--filter".to_owned(),
            format!("until={}", format_prune_age(older_than)),
        ])
        .env("DOCKER_BUILDKIT", "1");
        self.runner.output(options).await?;

        Ok(())
    }

    async fn ensure_volume(&self, spec: VolumeSpec) -> DockerResult<()> {
        let inspected = self
            .output(vec![
                "volume".to_owned(),
                "inspect".to_owned(),
                spec.name.clone(),
                "--format".to_owned(),
                "{{.Name}}".to_owned(),
            ])
            .await;
        if inspected.is_ok() {
            return Ok(());
        }

        let mut args = vec!["volume".to_owned(), "create".to_owned()];
        for (key, value) in sorted_pairs(&spec.labels) {
            args.push("--label".to_owned());
            args.push(format!("{key}={value}"));
        }
        args.push(spec.name.clone());
        self.output(args).await?;

        self.output(vec![
            "run".to_owned(),
            "--rm".to_owned(),
            "--network".to_owned(),
            "none".to_owned(),
            "--mount".to_owned(),
            format!("type=volume,source={},target=/volume", spec.name),
            "--entrypoint".to_owned(),
            "/bin/sh".to_owned(),
            self.probe_image.clone(),
            "-c".to_owned(),
            "chmod 0777 /volume".to_owned(),
        ])
        .await?;

        Ok(())
    }

    async fn volume_usage(&self, name: &str) -> DockerResult<(i64, bool)> {
        if self
            .output(vec![
                "volume".to_owned(),
                "inspect".to_owned(),
                name.to_owned(),
                "--format".to_owned(),
                "{{.Name}}".to_owned(),
            ])
            .await
            .is_err()
        {
            return Ok((0, false));
        }

        let output = self
            .output(vec![
                "run".to_owned(),
                "--rm".to_owned(),
                "--network".to_owned(),
                "none".to_owned(),
                "--mount".to_owned(),
                format!("type=volume,source={name},target=/volume,readonly"),
                "--entrypoint".to_owned(),
                "/bin/sh".to_owned(),
                self.probe_image.clone(),
                "-c".to_owned(),
                "du -sk /volume | cut -f1".to_owned(),
            ])
            .await
            .map_err(|error| DockerError::new(error.to_string()))?;

        let kilobytes = output.trim().parse::<i64>().map_err(|error| {
            DockerError::new(format!("read the Volume usage of {name}: {error}"))
        })?;

        Ok(((kilobytes + 1023) / 1024, true))
    }

    async fn container_stats(&self, container_id: &str) -> DockerResult<ContainerStats> {
        let output = self
            .output(vec![
                "stats".to_owned(),
                "--no-stream".to_owned(),
                "--format".to_owned(),
                "{{json .}}".to_owned(),
                container_id.to_owned(),
            ])
            .await?;

        let raw: RawStats = serde_json::from_str(output.trim()).map_err(|error| {
            DockerError::new(format!(
                "read the stats of container {container_id}: {error}"
            ))
        })?;

        Ok(ContainerStats {
            cpu_usage: parse_cpu_percent(&raw.cpu_perc),
            memory_usage_mb: parse_memory_mb(&raw.mem_usage),
        })
    }

    async fn dump_database(
        &self,
        container_name: &str,
        database_name: &str,
        username: &str,
        engine: &str,
        dest_path: &Path,
    ) -> DockerResult<()> {
        if engine == super::DATABASE_ENGINE_MYSQL {
            self.runner
                .output_to_file(
                    Self::docker(vec![
                        "exec".to_owned(),
                        container_name.to_owned(),
                        "sh".to_owned(),
                        "-c".to_owned(),
                        r#"MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump --user=root --single-transaction --no-tablespaces --routines --events --triggers --set-gtid-purged=OFF "$1""#.to_owned(),
                        "sh".to_owned(),
                        database_name.to_owned(),
                    ]),
                    dest_path,
                )
                .await?;

            return Ok(());
        }

        self.runner
            .output_to_file(
                Self::docker(vec![
                    "exec".to_owned(),
                    container_name.to_owned(),
                    "pg_dump".to_owned(),
                    "--format=custom".to_owned(),
                    "--no-password".to_owned(),
                    "--username".to_owned(),
                    username.to_owned(),
                    "--dbname".to_owned(),
                    database_name.to_owned(),
                ]),
                dest_path,
            )
            .await?;

        Ok(())
    }

    async fn archive_volume(&self, volume_name: &str, dest_path: &Path) -> DockerResult<()> {
        self.runner
            .output_to_file(
                Self::docker(vec![
                    "run".to_owned(),
                    "--rm".to_owned(),
                    "--network".to_owned(),
                    "none".to_owned(),
                    "--mount".to_owned(),
                    format!("type=volume,source={volume_name},target=/volume,readonly"),
                    "--entrypoint".to_owned(),
                    "tar".to_owned(),
                    self.probe_image.clone(),
                    "-czf".to_owned(),
                    "-".to_owned(),
                    "-C".to_owned(),
                    "/volume".to_owned(),
                    ".".to_owned(),
                ]),
                dest_path,
            )
            .await?;

        Ok(())
    }

    async fn restore_database(
        &self,
        container_name: &str,
        database_name: &str,
        username: &str,
        engine: &str,
        src_path: &Path,
    ) -> DockerResult<()> {
        if engine == super::DATABASE_ENGINE_MYSQL {
            return restore_mysql_database(self, container_name, database_name, src_path).await;
        }

        let temp_database = restore_temp_database_name(src_path);
        // The tenant role deliberately cannot create Databases: it only owns
        // its own. The temporary copy is therefore created by the shared
        // server's admin role but handed to the tenant, so `pg_restore` run as
        // the tenant produces objects the tenant can still read afterwards.
        let create = format!(
            "CREATE DATABASE {} OWNER {}",
            quote_sql_identifier(&temp_database),
            quote_sql_identifier(username)
        );
        exec_sql_as_admin(self, container_name, "postgres", &create)
            .await
            .map_err(|error| DockerError::new(format!("create the temporary Database: {error}")))?;

        let load = self
            .runner
            .run_file(
                Self::docker(vec![
                    "exec".to_owned(),
                    "-i".to_owned(),
                    container_name.to_owned(),
                    "pg_restore".to_owned(),
                    "--no-password".to_owned(),
                    "--username".to_owned(),
                    username.to_owned(),
                    "--dbname".to_owned(),
                    temp_database.clone(),
                ]),
                src_path,
            )
            .await;
        if let Err(error) = load {
            let _ = exec_sql_as_admin(
                self,
                container_name,
                "postgres",
                &format!(
                    "DROP DATABASE IF EXISTS {}",
                    quote_sql_identifier(&temp_database)
                ),
            )
            .await;
            return Err(DockerError::new(format!(
                "load the Backup into the temporary Database: {error}"
            )));
        }

        let terminate = format!(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = {} AND pid <> pg_backend_pid()",
            quote_sql_string(database_name)
        );
        let _ = exec_sql_as_admin(self, container_name, "postgres", &terminate).await;

        let drop_database = format!(
            "DROP DATABASE IF EXISTS {}",
            quote_sql_identifier(database_name)
        );
        if let Err(error) =
            exec_sql_as_admin(self, container_name, "postgres", &drop_database).await
        {
            let _ = exec_sql_as_admin(
                self,
                container_name,
                "postgres",
                &format!(
                    "DROP DATABASE IF EXISTS {}",
                    quote_sql_identifier(&temp_database)
                ),
            )
            .await;
            return Err(DockerError::new(format!("replace the Database: {error}")));
        }

        let rename = format!(
            "ALTER DATABASE {} RENAME TO {}",
            quote_sql_identifier(&temp_database),
            quote_sql_identifier(database_name)
        );
        exec_sql_as_admin(self, container_name, "postgres", &rename)
            .await
            .map_err(|error| DockerError::new(format!("rename the restored Database: {error}")))?;

        Ok(())
    }

    async fn restore_volume(&self, volume_name: &str, src_path: &Path) -> DockerResult<()> {
        let staging = restore_staging_name(src_path);
        let mount = format!("type=volume,source={volume_name},target=/volume");

        self.output(vec![
            "run".to_owned(),
            "--rm".to_owned(),
            "--network".to_owned(),
            "none".to_owned(),
            "--mount".to_owned(),
            mount.clone(),
            "--entrypoint".to_owned(),
            "mkdir".to_owned(),
            self.probe_image.clone(),
            "-p".to_owned(),
            format!("/volume/{staging}"),
        ])
        .await
        .map_err(|error| DockerError::new(format!("prepare the staging directory: {error}")))?;

        let extract = self
            .runner
            .run_file(
                Self::docker(vec![
                    "run".to_owned(),
                    "--rm".to_owned(),
                    "-i".to_owned(),
                    "--network".to_owned(),
                    "none".to_owned(),
                    "--mount".to_owned(),
                    mount.clone(),
                    "--entrypoint".to_owned(),
                    "tar".to_owned(),
                    self.probe_image.clone(),
                    "-xzf".to_owned(),
                    "-".to_owned(),
                    "-C".to_owned(),
                    format!("/volume/{staging}"),
                ]),
                src_path,
            )
            .await;
        if let Err(error) = extract {
            let _ = self.remove_volume_path(&mount, &staging).await;
            return Err(DockerError::new(format!(
                "extract the Backup into the staging directory: {error}"
            )));
        }

        let script = restore_swap_script(&staging);
        if let Err(error) = self
            .output(vec![
                "run".to_owned(),
                "--rm".to_owned(),
                "--network".to_owned(),
                "none".to_owned(),
                "--mount".to_owned(),
                mount.clone(),
                "--entrypoint".to_owned(),
                "sh".to_owned(),
                self.probe_image.clone(),
                "-c".to_owned(),
                script,
            ])
            .await
        {
            let _ = self.remove_volume_path(&mount, &staging).await;
            return Err(DockerError::new(format!(
                "replace the Volume contents: {error}"
            )));
        }

        Ok(())
    }

    async fn remove_volume(&self, name: &str) -> DockerResult<bool> {
        if self
            .output(vec![
                "volume".to_owned(),
                "inspect".to_owned(),
                name.to_owned(),
                "--format".to_owned(),
                "{{.Name}}".to_owned(),
            ])
            .await
            .is_err()
        {
            return Ok(false);
        }

        self.output(vec![
            "volume".to_owned(),
            "rm".to_owned(),
            "--force".to_owned(),
            name.to_owned(),
        ])
        .await?;

        Ok(true)
    }

    async fn list_volumes(
        &self,
        labels: Option<&HashMap<String, String>>,
    ) -> DockerResult<Vec<VolumeInfo>> {
        let mut args = vec![
            "volume".to_owned(),
            "ls".to_owned(),
            "--format".to_owned(),
            "{{.Name}}".to_owned(),
        ];
        if let Some(labels) = labels {
            for (key, value) in sorted_pairs(labels) {
                args.push("--filter".to_owned());
                args.push(format!("label={key}={value}"));
            }
        }

        let output = self.output(args).await?;

        let mut volumes = Vec::new();
        for name in output.split_whitespace() {
            let raw = match self
                .output(vec![
                    "volume".to_owned(),
                    "inspect".to_owned(),
                    name.to_owned(),
                    "--format".to_owned(),
                    "{{json .}}".to_owned(),
                ])
                .await
            {
                Ok(raw) => raw,
                Err(_) => continue,
            };

            let inspected: RawVolume = match serde_json::from_str(&raw) {
                Ok(inspected) => inspected,
                Err(_) => continue,
            };
            volumes.push(VolumeInfo {
                name: inspected.name,
                labels: inspected.labels,
            });
        }

        Ok(volumes)
    }

    async fn write_volume_files(
        &self,
        volume_name: &str,
        files: &[VolumeFile],
    ) -> DockerResult<()> {
        let owner = files
            .first()
            .map(|file| file.owner.as_str())
            .filter(|owner| !owner.is_empty())
            .unwrap_or(DEFAULT_VOLUME_FILE_OWNER);
        if !safe_volume_file_owner(owner) {
            return Err(DockerError::new(format!(
                "invalid Volume file owner {owner:?}"
            )));
        }

        let mut script = format!("set -e; mkdir -p /target; chown {owner} /target;");
        for file in files {
            if !safe_volume_file_name(&file.name) {
                return Err(DockerError::new(format!(
                    "invalid Volume file name {:?}",
                    file.name
                )));
            }
            let encoded = base64::engine::general_purpose::STANDARD.encode(file.content.as_bytes());
            script.push_str(&format!(
                " printf '%s' '{encoded}' | base64 -d > /target/{name}; chmod {mode:04o} /target/{name}; chown {owner} /target/{name};",
                name = file.name,
                mode = file.mode,
            ));
        }

        self.output(vec![
            "run".to_owned(),
            "--rm".to_owned(),
            "--network".to_owned(),
            "none".to_owned(),
            "--user".to_owned(),
            "0:0".to_owned(),
            "--mount".to_owned(),
            format!("type=volume,source={volume_name},target=/target"),
            "--entrypoint".to_owned(),
            "/bin/sh".to_owned(),
            self.probe_image.clone(),
            "-c".to_owned(),
            script,
        ])
        .await?;

        Ok(())
    }

    async fn exec(
        &self,
        container_id: &str,
        command: &[String],
        stdin: &str,
    ) -> DockerResult<String> {
        let mut args = vec![
            "exec".to_owned(),
            "--interactive".to_owned(),
            container_id.to_owned(),
        ];
        args.extend(command.iter().cloned());

        let mut options = Self::docker(args);
        if !stdin.is_empty() {
            options = options.stdin(stdin.to_owned());
        }

        Ok(self.runner.output(options).await?)
    }
}

impl CliDocker {
    async fn remove_volume_path(&self, mount: &str, name: &str) -> DockerResult<()> {
        let _ = self
            .output(vec![
                "run".to_owned(),
                "--rm".to_owned(),
                "--network".to_owned(),
                "none".to_owned(),
                "--mount".to_owned(),
                mount.to_owned(),
                "--entrypoint".to_owned(),
                "rm".to_owned(),
                self.probe_image.clone(),
                "-rf".to_owned(),
                format!("/volume/{name}"),
            ])
            .await;

        Ok(())
    }
}

async fn restore_mysql_database(
    docker: &CliDocker,
    container_name: &str,
    database_name: &str,
    src_path: &Path,
) -> DockerResult<()> {
    let temp_database = restore_temp_database_name(src_path);

    exec_mysql(
        docker,
        container_name,
        &format!(
            "DROP DATABASE IF EXISTS {}",
            quote_mysql_identifier(&temp_database)
        ),
    )
    .await
    .map_err(|error| DockerError::new(format!("reset the temporary Database: {error}")))?;
    exec_mysql(
        docker,
        container_name,
        &format!("CREATE DATABASE {}", quote_mysql_identifier(&temp_database)),
    )
    .await
    .map_err(|error| DockerError::new(format!("create the temporary Database: {error}")))?;
    if let Err(error) = import_mysql_dump(docker, container_name, &temp_database, src_path).await {
        let _ = exec_mysql(
            docker,
            container_name,
            &format!(
                "DROP DATABASE IF EXISTS {}",
                quote_mysql_identifier(&temp_database)
            ),
        )
        .await;
        return Err(DockerError::new(format!(
            "load the Backup into the temporary Database: {error}"
        )));
    }

    if let Err(error) = exec_mysql(
        docker,
        container_name,
        &format!(
            "DROP DATABASE IF EXISTS {}",
            quote_mysql_identifier(database_name)
        ),
    )
    .await
    {
        let _ = exec_mysql(
            docker,
            container_name,
            &format!(
                "DROP DATABASE IF EXISTS {}",
                quote_mysql_identifier(&temp_database)
            ),
        )
        .await;
        return Err(DockerError::new(format!("replace the Database: {error}")));
    }
    exec_mysql(
        docker,
        container_name,
        &format!("CREATE DATABASE {}", quote_mysql_identifier(database_name)),
    )
    .await
    .map_err(|error| DockerError::new(format!("recreate the Database: {error}")))?;
    import_mysql_dump(docker, container_name, database_name, src_path)
        .await
        .map_err(|error| DockerError::new(format!("apply the Backup to the Database: {error}")))?;

    let _ = exec_mysql(
        docker,
        container_name,
        &format!(
            "DROP DATABASE IF EXISTS {}",
            quote_mysql_identifier(&temp_database)
        ),
    )
    .await;

    Ok(())
}

async fn exec_mysql(docker: &CliDocker, container_name: &str, statement: &str) -> DockerResult<()> {
    docker
        .output(vec![
            "exec".to_owned(),
            container_name.to_owned(),
            "sh".to_owned(),
            "-c".to_owned(),
            r#"MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --user=root --execute="$1""#.to_owned(),
            "sh".to_owned(),
            statement.to_owned(),
        ])
        .await?;

    Ok(())
}

async fn import_mysql_dump(
    docker: &CliDocker,
    container_name: &str,
    database_name: &str,
    src_path: &Path,
) -> DockerResult<()> {
    docker
        .runner
        .run_file(
            Options::new("docker").args([
                "exec",
                "-i",
                container_name,
                "sh",
                "-c",
                r#"MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --user=root "$1""#,
                "sh",
                database_name,
            ]),
            src_path,
        )
        .await?;

    Ok(())
}

async fn exec_sql(
    docker: &CliDocker,
    container_name: &str,
    username: &str,
    database: &str,
    statement: &str,
) -> DockerResult<()> {
    docker
        .output(vec![
            "exec".to_owned(),
            container_name.to_owned(),
            "psql".to_owned(),
            "--no-password".to_owned(),
            "--username".to_owned(),
            username.to_owned(),
            "--dbname".to_owned(),
            database.to_owned(),
            "--command".to_owned(),
            statement.to_owned(),
        ])
        .await?;

    Ok(())
}

/// Runs a statement as the shared PostgreSQL server's admin role. Tenant roles
/// have no CREATEDB, so only the admin can create or rename the temporary
/// Database a Restore uses.
async fn exec_sql_as_admin(
    docker: &CliDocker,
    container_name: &str,
    database: &str,
    statement: &str,
) -> DockerResult<()> {
    exec_sql(
        docker,
        container_name,
        super::databases::SHARED_POSTGRES_ADMIN,
        database,
        statement,
    )
    .await
}

fn quote_mysql_identifier(value: &str) -> String {
    format!("`{}`", value.replace('`', "``"))
}

fn quote_sql_identifier(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

fn quote_sql_string(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn restore_swap_script(staging: &str) -> String {
    format!(
        r#"set -e
cd /volume
mkdir -p .stealth-restore-old
for entry in * .[!.]*; do
  [ -e "$entry" ] || continue
  case "$entry" in
    .stealth-restore-*) continue ;;
  esac
  mv "$entry" .stealth-restore-old/
done
if ! (cd "{staging}" && tar -cf - .) | tar -xf - -C .; then
  for entry in * .[!.]*; do
    [ -e "$entry" ] || continue
    case "$entry" in
      .stealth-restore-*) continue ;;
    esac
    rm -rf "$entry"
  done
  for entry in .stealth-restore-old/* .stealth-restore-old/.[!.]*; do
    [ -e "$entry" ] || continue
    mv "$entry" .
  done
  rm -rf .stealth-restore-old "{staging}"
  exit 1
fi
rm -rf .stealth-restore-old "{staging}"
"#
    )
}

const DEFAULT_VOLUME_FILE_OWNER: &str = "101:101";

fn safe_volume_file_owner(owner: &str) -> bool {
    let parts: Vec<&str> = owner.split(':').collect();
    if parts.len() != 2 {
        return false;
    }
    parts
        .iter()
        .all(|part| !part.is_empty() && part.chars().all(|char| char.is_ascii_digit()))
}

fn safe_volume_file_name(name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." {
        return false;
    }
    name.chars()
        .all(|char| char.is_ascii_alphanumeric() || char == '.' || char == '_' || char == '-')
}

fn redact_environment(message: &str, environment: &HashMap<String, String>) -> String {
    let mut message = message.to_owned();
    for value in environment.values() {
        if value.is_empty() {
            continue;
        }
        message = message.replace(value, "***");
    }

    message
}

fn split_timestamp(line: &str) -> (OffsetDateTime, String) {
    let Some((prefix, message)) = line.split_once(' ') else {
        return (OffsetDateTime::now_utc(), line.to_owned());
    };

    match OffsetDateTime::parse(prefix, &Rfc3339) {
        Ok(written_at) => (written_at, message.to_owned()),
        Err(_) => (OffsetDateTime::now_utc(), line.to_owned()),
    }
}

fn parse_docker_created_at(value: &str) -> Option<OffsetDateTime> {
    // `docker image ls --format {{.CreatedAt}}` prints
    // "2026-11-08 02:43:11 +0000 UTC"; the trailing zone name is ignored.
    let trimmed = value.trim();
    let prefix: String = trimmed.chars().take(25).collect();
    let format = time::macros::format_description!(
        "[year]-[month]-[day] [hour]:[minute]:[second] [offset_hour sign:mandatory][offset_minute]"
    );

    OffsetDateTime::parse(&prefix, format).ok()
}

fn parse_cpu_percent(value: &str) -> f64 {
    let trimmed = value.trim().trim_end_matches('%');
    match trimmed.parse::<f64>() {
        Ok(percent) if percent >= 0.0 => percent / 100.0,
        _ => 0.0,
    }
}

fn parse_memory_mb(value: &str) -> i64 {
    let current = value
        .split('/')
        .next()
        .unwrap_or_default()
        .trim()
        .to_owned();
    if current.is_empty() {
        return 0;
    }

    let mut number = current.clone();
    let mut unit = "";
    for candidate in ["TiB", "GiB", "MiB", "KiB", "B"] {
        if let Some(stripped) = current.strip_suffix(candidate) {
            unit = candidate;
            number = stripped.trim().to_owned();
            break;
        }
    }

    let amount = match number.parse::<f64>() {
        Ok(amount) if amount >= 0.0 => amount,
        _ => return 0,
    };

    let amount = match unit {
        "TiB" => amount * 1024.0 * 1024.0,
        "GiB" => amount * 1024.0,
        "KiB" => amount / 1024.0,
        "B" => amount / (1024.0 * 1024.0),
        _ => amount,
    };

    amount.round() as i64
}

fn format_cpu(value: f64) -> String {
    let mut formatted = format!("{value}");
    if formatted.contains('.') {
        while formatted.ends_with('0') {
            formatted.pop();
        }
        if formatted.ends_with('.') {
            formatted.pop();
        }
    }

    formatted
}

fn format_prune_age(older_than: Duration) -> String {
    let hours = older_than.as_secs() / 3600;
    format!("{}h", hours.max(1))
}

pub(crate) fn sorted_pairs(values: &HashMap<String, String>) -> Vec<(String, String)> {
    let mut pairs: Vec<(String, String)> = values
        .iter()
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    pairs.sort_by(|left, right| left.0.cmp(&right.0));

    pairs
}

#[derive(Debug, Deserialize)]
struct RawContainer {
    #[serde(rename = "Id", default)]
    id: String,
    #[serde(rename = "Name", default)]
    name: String,
    #[serde(rename = "State", default)]
    state: RawState,
    #[serde(rename = "RestartCount", default)]
    restart_count: i64,
    #[serde(rename = "HostConfig", default)]
    host_config: RawHostConfig,
    #[serde(rename = "Config", default)]
    config: RawConfig,
    #[serde(rename = "NetworkSettings", default)]
    network_settings: RawNetworkSettings,
}

#[derive(Debug, Default, Deserialize)]
struct RawState {
    #[serde(rename = "Status", default)]
    status: String,
    #[serde(rename = "Restarting", default)]
    restarting: bool,
}

#[derive(Debug, Default, Deserialize)]
struct RawHostConfig {
    #[serde(rename = "RestartPolicy", default)]
    restart_policy: RawRestartPolicy,
}

#[derive(Debug, Default, Deserialize)]
struct RawRestartPolicy {
    #[serde(rename = "Name", default)]
    name: String,
}

#[derive(Debug, Default, Deserialize)]
struct RawConfig {
    #[serde(rename = "Labels", default)]
    labels: HashMap<String, String>,
    #[serde(rename = "Image", default)]
    image: String,
}

#[derive(Debug, Default, Deserialize)]
struct RawNetworkSettings {
    #[serde(rename = "Networks", default)]
    networks: HashMap<String, RawNetwork>,
    #[serde(rename = "Ports", default)]
    ports: HashMap<String, Option<Vec<RawPortBinding>>>,
}

#[derive(Debug, Default, Deserialize)]
struct RawNetwork {
    #[serde(rename = "IPAddress", default)]
    #[allow(dead_code)]
    ip_address: String,
}

#[derive(Debug, Default, Deserialize)]
struct RawPortBinding {
    #[serde(rename = "HostIp", default)]
    #[allow(dead_code)]
    host_ip: String,
    #[serde(rename = "HostPort", default)]
    host_port: String,
}

#[derive(Debug, Default, Deserialize)]
struct RawStats {
    #[serde(rename = "CPUPerc", default)]
    cpu_perc: String,
    #[serde(rename = "MemUsage", default)]
    mem_usage: String,
}

#[derive(Debug, Default, Deserialize)]
struct RawVolume {
    #[serde(rename = "Name", default)]
    name: String,
    #[serde(rename = "Labels", default)]
    labels: HashMap<String, String>,
}

// Serde helper used by tests that need to serialise a route identity.

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_unpublished_port_bindings() {
        // `docker inspect` reports an exposed-but-unpublished port as `null`,
        // not as an empty list, so the port map must tolerate null values.
        let raw: RawContainer = serde_json::from_str(
            r#"{"Id":"x","NetworkSettings":{"Ports":{"80/tcp":null,"443/tcp":[{"HostPort":"8443"}]}}}"#,
        )
        .expect("inspect payload parses");
        assert!(raw.network_settings.ports["80/tcp"].is_none());
        assert_eq!(
            raw.network_settings.ports["443/tcp"].as_ref().map(Vec::len),
            Some(1)
        );
    }

    #[test]
    fn parses_cpu_percent() {
        assert!((parse_cpu_percent("12.50%") - 0.125).abs() < f64::EPSILON);
        assert_eq!(parse_cpu_percent("nope"), 0.0);
    }

    #[test]
    fn parses_memory_units() {
        assert_eq!(parse_memory_mb("12.5MiB / 512MiB"), 13);
        assert_eq!(parse_memory_mb("1GiB / 2GiB"), 1024);
        assert_eq!(parse_memory_mb("512KiB / 1MiB"), 1);
    }

    #[test]
    fn validates_volume_file_names() {
        assert!(safe_volume_file_name("nginx.conf"));
        assert!(!safe_volume_file_name("../escape"));
        assert!(safe_volume_file_owner("101:101"));
        assert!(!safe_volume_file_owner("101"));
    }

    #[test]
    fn sorts_pairs() {
        let mut values = HashMap::new();
        values.insert("b".to_owned(), "2".to_owned());
        values.insert("a".to_owned(), "1".to_owned());
        assert_eq!(
            sorted_pairs(&values),
            vec![
                ("a".to_owned(), "1".to_owned()),
                ("b".to_owned(), "2".to_owned())
            ]
        );
    }
}
