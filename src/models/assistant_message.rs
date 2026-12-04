use laravel::model::model;
use laravel::time::Timestamp;

/// One stored UIMessage. `parts` keeps the shape the browser rendered, so a
/// reopened thread shows exactly what the stream produced, tool calls included.
#[model(table = "admin_assistant_message")]
pub struct AssistantMessage {
    pub id: String,
    #[column("conversationId")]
    pub conversation_id: String,
    pub role: String,
    pub parts: serde_json::Value,
    pub metadata: Option<serde_json::Value>,
    #[column("createdAt")]
    pub created_at: Timestamp,
}
