use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "organization")]
pub struct Organization {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub logo: Option<String>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    pub metadata: Option<serde_json::Value>,
    #[column("suspendedAt")]
    pub suspended_at: Option<Timestamp>,
}
