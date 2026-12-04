use laravel::model::model;
use laravel::time::Timestamp;

/// A Platform Admin's private AI Chat thread. Ownership is per admin, not per
/// Organization: the assistant reads cross-Organization data by design.
#[model(table = "admin_assistant_conversation")]
pub struct AssistantConversation {
    pub id: String,
    #[column("adminUserId")]
    pub admin_user_id: String,
    pub title: String,
    pub model: Option<String>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
    #[column("archivedAt")]
    pub archived_at: Option<Timestamp>,
}
