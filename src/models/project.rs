use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "project")]
pub struct Project {
    pub id: String,
    #[column("organizationId")]
    pub organization_id: String,
    pub name: String,
    pub slug: String,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
}
