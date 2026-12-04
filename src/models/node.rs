use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "node")]
pub struct Node {
    pub id: String,
    pub name: String,
    #[column("baseUrl")]
    pub base_url: String,
    #[column("tokenHash")]
    pub token_hash: String,
    #[default]
    pub status: String,
    #[column("lastSeenAt")]
    pub last_seen_at: Option<Timestamp>,
    #[default]
    pub capacity: serde_json::Value,
    #[column("createdAt")]
    pub created_at: Timestamp,
}
