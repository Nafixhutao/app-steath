use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "backup")]
pub struct Backup {
    pub id: String,
    #[column("organizationId")]
    pub organization_id: Option<String>,
    #[column("projectId")]
    pub project_id: Option<String>,
    #[column("targetType")]
    pub target_type: String,
    #[column("targetId")]
    pub target_id: Option<String>,
    #[default]
    pub status: String,
    #[column("storageKey")]
    pub storage_key: Option<String>,
    #[column("storageProvider")]
    pub storage_provider: Option<String>,
    #[column("sizeBytes")]
    #[default]
    pub size_bytes: i64,
    #[column("errorMessage")]
    pub error_message: Option<String>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
    #[column("expiresAt")]
    pub expires_at: Timestamp,
}
