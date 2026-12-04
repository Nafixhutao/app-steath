use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "restore")]
pub struct Restore {
    pub id: String,
    #[column("organizationId")]
    pub organization_id: String,
    #[column("projectId")]
    pub project_id: Option<String>,
    #[column("backupId")]
    pub backup_id: Option<String>,
    #[column("targetType")]
    pub target_type: String,
    #[column("targetId")]
    pub target_id: String,
    #[default]
    pub status: String,
    #[column("errorMessage")]
    pub error_message: Option<String>,
    #[column("createdBy")]
    pub created_by: Option<String>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("startedAt")]
    pub started_at: Option<Timestamp>,
    #[column("finishedAt")]
    pub finished_at: Option<Timestamp>,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
}
