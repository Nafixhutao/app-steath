use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "custom_domain")]
pub struct CustomDomain {
    pub id: String,
    #[column("serviceId")]
    pub service_id: String,
    pub hostname: String,
    #[default]
    pub status: String,
    #[column("verificationToken")]
    pub verification_token: String,
    #[column("certificateStatus")]
    #[default]
    pub certificate_status: String,
    #[column("verifiedAt")]
    pub verified_at: Option<Timestamp>,
    #[column("lastError")]
    pub last_error: Option<String>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
}
