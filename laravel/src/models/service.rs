use laravel::model::model;
use laravel::numeric::Decimal;
use laravel::time::Timestamp;

#[model(table = "service")]
pub struct Service {
    pub id: String,
    #[column("projectId")]
    pub project_id: String,
    pub name: String,
    pub slug: String,
    #[column("repoUrl")]
    pub repo_url: String,
    #[default]
    pub branch: String,
    #[column("dockerfilePath")]
    #[default]
    pub dockerfile_path: String,
    #[column("containerPort")]
    #[default]
    pub container_port: i32,
    #[column("healthPath")]
    pub health_path: Option<String>,
    #[default]
    pub status: String,
    #[column("platformHostname")]
    pub platform_hostname: String,
    #[column("cpuLimit")]
    #[default]
    pub cpu_limit: Decimal,
    #[column("memoryLimitMb")]
    #[default]
    pub memory_limit_mb: i32,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
    #[column("envRevision")]
    #[default]
    pub env_revision: i32,
    #[column("suspendedFromStatus")]
    pub suspended_from_status: Option<String>,
    #[column("organizationSuspended")]
    #[default]
    pub organization_suspended: bool,
    #[column("autoDeploy")]
    #[default]
    pub auto_deploy: bool,
    #[column("lastAutoDeploySha")]
    pub last_auto_deploy_sha: Option<String>,
    #[column("previewOfServiceId")]
    pub preview_of_service_id: Option<String>,
    #[column("previewExpiresAt")]
    pub preview_expires_at: Option<Timestamp>,
}
