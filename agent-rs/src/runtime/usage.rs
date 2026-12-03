//! Resource usage the node currently owns. The Control Plane stores each report
//! as a snapshot, so the dashboard does not have to ask Docker per request.
//!
//! Port of `agent/internal/runtime/usage.go`.

use std::collections::HashMap;

use super::docker::{LABEL_SERVICE_ID, LABEL_TYPE, LABEL_VOLUME_NAME, RESOURCE_TYPE_SERVICE};
use super::{
    DATABASE_ENGINE_MYSQL, DATABASE_ENGINE_POSTGRES, DatabaseUsage, Manager, RuntimeError,
    RuntimeResult, ServiceUsage, UsageReport,
};
use crate::util::now_rfc3339;

impl Manager {
    /// Measures every Service and Database on the node. A resource whose
    /// container is gone is simply absent from the report; the Control Plane
    /// treats an absent entry as zero usage.
    pub(crate) async fn usage_report(&self) -> RuntimeResult<UsageReport> {
        let mut report = UsageReport {
            captured_at: now_rfc3339(),
            services: Vec::new(),
            databases: Vec::new(),
        };

        let containers = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_SERVICE.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        for container in containers {
            let Some(service_id) = container.labels.get(LABEL_SERVICE_ID) else {
                continue;
            };
            if service_id.is_empty() {
                continue;
            }

            let mut usage = ServiceUsage {
                service_id: service_id.clone(),
                cpu_usage: 0.0,
                memory_usage_mb: 0,
                volume_usage_mb: 0,
            };
            if container.running() {
                match self.docker.container_stats(&container.id).await {
                    Ok(stats) => {
                        usage.cpu_usage = stats.cpu_usage;
                        usage.memory_usage_mb = stats.memory_usage_mb;
                    }
                    Err(error) => {
                        tracing::warn!(
                            service = %service_id,
                            "usage: could not read stats: {error}"
                        );
                    }
                }
            }

            if let Some(name) = container.labels.get(LABEL_VOLUME_NAME) {
                if !name.is_empty() {
                    if let Ok((megabytes, true)) = self.docker.volume_usage(name).await {
                        usage.volume_usage_mb = megabytes;
                    }
                }
            }

            report.services.push(usage);
        }

        // A Database has no container of its own, so usage is reported per
        // schema. The Control Plane, which knows the id too, joins them.
        for engine in [DATABASE_ENGINE_MYSQL, DATABASE_ENGINE_POSTGRES] {
            for tenant in self.tenants(engine).await {
                let usage = self.tenant_usage(engine, &tenant.schema).await;
                report.databases.push(DatabaseUsage {
                    database_name: tenant.schema,
                    usage_mb: usage,
                });
            }
        }

        Ok(report)
    }
}
