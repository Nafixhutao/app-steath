//! Host inspection: Docker and BuildKit availability plus basic capacity. A
//! failed probe reports the node as unhealthy instead of hiding the failure, so
//! the Control Plane can block Deployments before a Build is attempted.

use std::sync::Arc;
use std::time::Duration;

use crate::api::contract::NodeInfo as NodeInfoBody;
use crate::exec::{Executor, Options};

pub struct NodeInfo {
    name: String,
    executor: Arc<dyn Executor>,
    timeout: Duration,
}

impl NodeInfo {
    pub fn new(name: impl Into<String>, executor: Arc<dyn Executor>) -> Self {
        Self {
            name: name.into(),
            executor,
            timeout: Duration::from_secs(5),
        }
    }

    pub async fn info(&self) -> NodeInfoBody {
        let version = tokio::time::timeout(
            self.timeout,
            self.executor.output(Options::new("docker").args([
                "version",
                "--format",
                "{{.Server.Version}}",
            ])),
        )
        .await;

        let docker_version = match version {
            Ok(Ok(output)) => output.trim().to_owned(),
            _ => {
                return NodeInfoBody {
                    name: Some(self.name.clone()),
                    status: "error".to_owned(),
                    docker_version: "unavailable".to_owned(),
                    buildkit_available: false,
                    cpu_count: Some(cpu_count()),
                    memory_mb: Some(memory_mb()),
                };
            }
        };

        let buildkit_available = tokio::time::timeout(
            self.timeout,
            self.executor
                .output(Options::new("docker").args(["buildx", "version"])),
        )
        .await
        .is_ok_and(|result| result.is_ok());

        NodeInfoBody {
            name: Some(self.name.clone()),
            status: "ok".to_owned(),
            docker_version,
            buildkit_available,
            cpu_count: Some(cpu_count()),
            memory_mb: Some(memory_mb()),
        }
    }
}

fn cpu_count() -> i64 {
    std::thread::available_parallelism()
        .map(|value| value.get() as i64)
        .unwrap_or(1)
}

/// Total host memory in megabytes, or 0 when `/proc/meminfo` cannot be read.
fn memory_mb() -> i64 {
    match std::fs::read("/proc/meminfo") {
        Ok(data) => crate::hostmetrics::parse_mem(data.as_slice()).1,
        Err(_) => 0,
    }
}
