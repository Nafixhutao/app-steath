use laravel::model::model;
use laravel::time::Timestamp;

/// A platform-managed Database row. Named `DatabaseInstance` because `Database`
/// would collide with the database module in this crate.
#[model(table = "database")]
pub struct DatabaseInstance {
    pub id: String,
    #[column("projectId")]
    pub project_id: String,
    #[default]
    pub engine: String,
    #[default]
    pub version: String,
    #[column("databaseName")]
    #[default]
    pub database_name: String,
    #[default]
    pub username: String,
    #[column("encryptedPassword")]
    pub encrypted_password: String,
    #[column("storageLimitMb")]
    #[default]
    pub storage_limit_mb: i32,
    #[default]
    pub status: String,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
    #[column("phpMyAdminHostname")]
    pub php_my_admin_hostname: Option<String>,
}
