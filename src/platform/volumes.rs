use laravel::db;
use laravel::errors::Status;
use serde::Serialize;

use crate::models::Volume;
use crate::platform::audit;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::quota::Quotas;
use crate::platform::revisions;
use crate::platform::services;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeSummary {
    pub id: String,
    pub service_id: String,
    pub mount_path: String,
    pub size_mb: i32,
    pub usage_mb: Option<i64>,
    /// False until the first Deployment created the Docker Volume.
    pub exists: bool,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceVolume {
    pub volume: Option<VolumeSummary>,
    /// True when a Volume change is saved but not live yet.
    pub needs_redeploy: bool,
}

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidVolume(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("This Service already has a Volume.")]
#[status(409)]
pub struct VolumeExists;

#[derive(Debug, thiserror::Error, Status)]
#[error("This Service has no Volume yet.")]
#[status(404)]
pub struct VolumeNotFound;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not remove the Volume. Stop the Service first, then try again.")]
#[status(409)]
pub struct VolumeInUse;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not remove the Volume. Try again when the node is healthy.")]
#[status(502)]
pub struct RemovalFailed;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidVolume(message.into()))
}

/// Validates the mount path: absolute, no root escape, and restricted to
/// characters that cannot break the `--mount` argument.
pub fn normalize_mount_path(value: &str) -> laravel::Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(invalid("The Volume mount path is required."));
    }

    let mount_path = if trimmed.len() > 1 {
        trimmed.trim_end_matches('/').to_owned()
    } else {
        trimmed.to_owned()
    };
    let segments = mount_path.split('/').filter(|s| !s.is_empty());

    let valid = mount_path.len() <= 255
        && mount_path != "/"
        && mount_path.starts_with('/')
        && mount_path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-'))
        && !segments.clone().any(|segment| segment == "." || segment == "..");

    if !valid {
        return Err(invalid(
            "The mount path must be absolute, such as /data, using letters, digits, dots, hyphens, and underscores.",
        ));
    }

    Ok(mount_path)
}

fn normalize_size_mb(value: Option<i32>) -> laravel::Result<i32> {
    let value = value.unwrap_or(Quotas::VOLUME_MB_PER_SERVICE);
    if !(1..=Quotas::VOLUME_MB_PER_SERVICE).contains(&value) {
        return Err(invalid(format!(
            "The Volume size must be a whole number of MB between 1 and {}.",
            Quotas::VOLUME_MB_PER_SERVICE
        )));
    }
    Ok(value)
}

/// The Docker Volume name is derived from the Service id, so it never moves.
fn docker_volume_name(service_id: &str) -> String {
    format!("stealth-vol-{service_id}")
}

async fn measure(volume: &Volume) -> laravel::Result<(Option<i64>, bool)> {
    let Some(node) = nodes::healthy().await? else {
        return Ok((None, false));
    };

    match node_agent::read_volume(&node, &volume.docker_volume_name, volume.size_mb).await {
        node_agent::Reply::Accepted(state) => Ok((Some(state.usage_mb), state.exists)),
        // A Volume the node does not have is gone, not unknown: report zero used.
        node_agent::Reply::Refused(404) => Ok((Some(0), false)),
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => Ok((None, false)),
    }
}

fn to_summary(volume: &Volume, usage_mb: Option<i64>, exists: bool) -> VolumeSummary {
    VolumeSummary {
        id: volume.id.clone(),
        service_id: volume.service_id.clone(),
        mount_path: volume.mount_path.clone(),
        size_mb: volume.size_mb,
        usage_mb,
        exists,
        created_at: volume.created_at,
        updated_at: volume.updated_at,
    }
}

pub async fn get_service_volume(organization_id: &str, service_id: &str) -> laravel::Result<ServiceVolume> {
    services::get(organization_id, service_id).await?;

    let needs_redeploy = services::needs_redeploy(service_id).await?;
    let volume = Volume::query()
        .filter(Volume::service_id.eq(service_id))
        .first()
        .await?;

    let Some(volume) = volume else {
        return Ok(ServiceVolume {
            volume: None,
            needs_redeploy,
        });
    };

    let (usage_mb, exists) = measure(&volume).await?;

    Ok(ServiceVolume {
        volume: Some(to_summary(&volume, usage_mb, exists)),
        needs_redeploy,
    })
}

/// Records the one Volume a Service may have. The Docker Volume itself is created
/// by the agent on the next Deployment.
pub async fn create_volume(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    mount_path: &str,
    size_mb: Option<i32>,
) -> laravel::Result<VolumeSummary> {
    let mount_path = normalize_mount_path(mount_path)?;
    let size_mb = normalize_size_mb(size_mb)?;
    services::get(organization_id, service_id).await?;

    let id = laravel::str::uuid().to_string();
    let name = docker_volume_name(service_id);
    if Volume::query()
        .filter(Volume::service_id.eq(service_id))
        .exists()
        .await?
    {
        return Err(VolumeExists.into());
    }

    let volume = db::query!(
        r#"INSERT INTO "volume" ("id", "serviceId", "dockerVolumeName", "mountPath", "sizeMb")
           VALUES ({id}, {service_id}, {name}, {mount_path}, {size_mb})
           RETURNING *"#
    )
    .insert_returning_as::<Volume>()
    .await?
    .ok_or_else(|| laravel::Error::msg("The Volume was not saved."))?;

    revisions::bump_revision(service_id).await?;

    audit::record(
        "volume.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "serviceId": service_id,
            "volumeId": volume.id,
            "mountPath": volume.mount_path,
            "sizeMb": volume.size_mb,
        }),
    )
    .await?;

    Ok(to_summary(&volume, Some(0), false))
}

/// Deletes the Volume and its data. The agent is asked first: a node that cannot
/// remove the data must not leave the user thinking it is gone.
pub async fn delete_volume(organization_id: &str, service_id: &str, actor_user_id: &str) -> laravel::Result<()> {
    services::get(organization_id, service_id).await?;

    let volume = Volume::query()
        .filter(Volume::service_id.eq(service_id))
        .first()
        .await?
        .ok_or(VolumeNotFound)?;

    let removed = match nodes::healthy().await? {
        Some(node) => node_agent::remove_volume(&node, &volume.docker_volume_name).await,
        None => node_agent::Reply::Unreachable,
    };

    match removed {
        node_agent::Reply::Accepted(_) | node_agent::Reply::Refused(404) => {}
        node_agent::Reply::Refused(409) => return Err(VolumeInUse.into()),
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            return Err(RemovalFailed.into());
        }
    }

    let id = &volume.id;
    db::query!(r#"DELETE FROM "volume" WHERE "id" = {id} AND "serviceId" = {service_id}"#)
        .delete()
        .await?;
    revisions::bump_revision(service_id).await?;

    audit::record(
        "volume.deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "serviceId": service_id,
            "volumeId": volume.id,
            "dockerVolumeName": volume.docker_volume_name,
        }),
    )
    .await?;

    Ok(())
}

/// The Volume a Deployment must mount, in the shape the Node Agent expects.
pub async fn load_deployment_volume(service_id: &str) -> laravel::Result<Option<node_agent::DeployVolume>> {
    let volume = Volume::query()
        .filter(Volume::service_id.eq(service_id))
        .first()
        .await?;

    Ok(volume.map(|volume| node_agent::DeployVolume {
        name: volume.docker_volume_name,
        mount_path: volume.mount_path,
        size_mb: volume.size_mb,
    }))
}
