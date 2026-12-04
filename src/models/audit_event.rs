use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "audit_event")]
pub struct AuditEvent {
    pub id: i64,
    #[column("organizationId")]
    pub organization_id: Option<String>,
    #[column("actorUserId")]
    pub actor_user_id: Option<String>,
    #[column("targetUserId")]
    pub target_user_id: Option<String>,
    pub action: String,
    #[default]
    pub details: serde_json::Value,
    #[column("createdAt")]
    pub created_at: Timestamp,
}
