use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "deployment")]
pub struct Deployment {
    pub id: String,
    #[column("serviceId")]
    pub service_id: String,
    #[default]
    pub status: String,
    #[column("commitSha")]
    pub commit_sha: Option<String>,
    #[column("imageRef")]
    pub image_ref: Option<String>,
    #[column("buildLogKey")]
    pub build_log_key: Option<String>,
    #[column("runtimeLogKey")]
    pub runtime_log_key: Option<String>,
    #[column("errorMessage")]
    pub error_message: Option<String>,
    #[column("createdBy")]
    pub created_by: Option<String>,
    #[column("startedAt")]
    pub started_at: Option<Timestamp>,
    #[column("finishedAt")]
    pub finished_at: Option<Timestamp>,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("envRevision")]
    #[default]
    pub env_revision: i32,
}
