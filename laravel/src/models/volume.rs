use laravel::model::model;
use laravel::time::Timestamp;

#[model(table = "volume")]
pub struct Volume {
    pub id: String,
    #[column("serviceId")]
    pub service_id: String,
    #[column("dockerVolumeName")]
    pub docker_volume_name: String,
    #[column("mountPath")]
    pub mount_path: String,
    #[column("sizeMb")]
    #[default]
    pub size_mb: i32,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
}
