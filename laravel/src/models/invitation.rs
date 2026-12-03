use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "invitation")]
pub struct Invitation {
    pub id: String,
    #[column("organizationId")]
    pub organization_id: String,
    pub email: String,
    pub role: Option<String>,
    #[default]
    pub status: String,
    #[column("expiresAt")]
    pub expires_at: Timestamp,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("inviterId")]
    pub inviter_id: String,
}
