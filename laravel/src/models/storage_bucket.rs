use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "storage_bucket")]
pub struct StorageBucket {
    pub id: String,
    #[column("projectId")]
    pub project_id: String,
    pub name: String,
    #[column("objectName")]
    pub object_name: String,
    #[column("accessKey")]
    pub access_key: String,
    #[column("encryptedSecretKey")]
    pub encrypted_secret_key: String,
    #[default]
    pub public: bool,
    #[column("quotaMb")]
    #[default]
    pub quota_mb: i32,
    #[default]
    pub status: String,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
}
