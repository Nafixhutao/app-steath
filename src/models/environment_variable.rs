use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "environment_variable")]
pub struct EnvironmentVariable {
    pub id: String,
    #[column("serviceId")]
    pub service_id: String,
    pub key: String,
    #[column("valueCiphertext")]
    pub value_ciphertext: String,
    #[column("createdBy")]
    pub created_by: Option<String>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
}
