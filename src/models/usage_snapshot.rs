use laravel::model::model;
use laravel::numeric::Decimal;
use laravel::time::Timestamp;

#[model(table = "usage_snapshot")]
pub struct UsageSnapshot {
    pub id: String,
    #[column("organizationId")]
    pub organization_id: String,
    #[column("projectId")]
    pub project_id: Option<String>,
    #[column("serviceId")]
    pub service_id: Option<String>,
    #[column("databaseId")]
    pub database_id: Option<String>,
    #[column("cpuUsage")]
    #[default]
    pub cpu_usage: Decimal,
    #[column("memoryUsageMb")]
    #[default]
    pub memory_usage_mb: i32,
    #[column("volumeUsageMb")]
    #[default]
    pub volume_usage_mb: i32,
    #[column("databaseUsageMb")]
    #[default]
    pub database_usage_mb: i32,
    #[column("capturedAt")]
    pub captured_at: Timestamp,
}
