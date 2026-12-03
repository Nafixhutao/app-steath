use laravel::db::{self, col};
use laravel::prelude::*;
use serde::Serialize;

use crate::models::{Deployment, Service};
use crate::platform::{audit, databases, environment_variables, jobs, node_agent, nodes, services, volumes};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentSummary {
    pub id: String,
    pub service_id: String,
    pub status: String,
    pub commit_sha: Option<String>,
    pub image_ref: Option<String>,
    pub error_message: Option<String>,
    pub created_by: Option<String>,
    pub started_at: Option<laravel::time::Timestamp>,
    pub finished_at: Option<laravel::time::Timestamp>,
    pub created_at: laravel::time::Timestamp,
}

impl From<Deployment> for DeploymentSummary {
    fn from(deployment: Deployment) -> Self {
        Self {
            id: deployment.id,
            service_id: deployment.service_id,
            status: deployment.status,
            commit_sha: deployment.commit_sha,
            image_ref: deployment.image_ref,
            error_message: deployment.error_message,
            created_by: deployment.created_by,
            started_at: deployment.started_at,
            finished_at: deployment.finished_at,
            created_at: deployment.created_at,
        }
    }
}

pub async fn list(organization_id: &str, service_id: &str) -> laravel::Result<Vec<DeploymentSummary>> {
    services::get(organization_id, service_id).await?;

    let deployments = Deployment::query()
        .filter(Deployment::service_id.eq(service_id))
        .order_by(col("createdAt").desc())
        .get()
        .await?;

    Ok(deployments.into_iter().map(Into::into).collect())
}

pub async fn get(organization_id: &str, deployment_id: &str) -> laravel::Result<DeploymentSummary> {
    let deployment = db::query!(
        r#"SELECT d.* FROM "deployment" d
           JOIN "service" s ON s."id" = d."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id} AND d."id" = {deployment_id}"#
    )
    .select_one_as::<Deployment>()
    .await?
    .or_abort(404)?;

    Ok(deployment.into())
}

/// Health shown next to a Deployment: whether its Service currently serves traffic.
pub async fn service_status(service_id: &str) -> laravel::Result<String> {
    db::query!(r#"SELECT "status" FROM "service" WHERE "id" = {service_id}"#)
        .scalar::<String>()
        .await?
        .ok_or_else(|| laravel::Error::msg("Service tidak ditemukan."))
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(409)]
pub struct DeploymentConflict(pub String);

const BUILD_JOB: &str = "deployment.build";

/// Creates a Deployment in `queued` and its Build Job in one transaction, so a
/// Deployment can never exist without the Job that will process it.
pub async fn trigger(organization_id: &str, service_id: &str, user_id: &str) -> laravel::Result<DeploymentSummary> {
    nodes::require_healthy().await?;

    let deployment = db::transaction(async |_| {
        let service = db::query!(
            r#"SELECT s.* FROM "service" s
               JOIN "project" p ON p."id" = s."projectId"
               WHERE p."organizationId" = {organization_id} AND s."id" = {service_id}
               FOR UPDATE OF s"#
        )
        .select_one_as::<Service>()
        .await?
        .ok_or_else(|| laravel::Error::from(DeploymentConflict("Service tidak ditemukan.".into())))?;

        if service.status == "suspended" {
            return Err(DeploymentConflict("Service ditangguhkan dan tidak bisa di-deploy.".into()).into());
        }

        let active = db::query!(
            r#"SELECT "id" FROM "deployment"
               WHERE "serviceId" = {service_id}
                 AND "status" IN ('queued','building','deploying')
               LIMIT 1"#
        )
        .scalar::<String>()
        .await?;
        if active.is_some() {
            return Err(DeploymentConflict("Service ini sudah punya Deployment yang berjalan.".into()).into());
        }

        let env_revision = service.env_revision;
        let deployment = db::query!(
            r#"INSERT INTO "deployment"
                 ("id", "serviceId", "status", "commitSha", "imageRef", "createdBy", "startedAt", "envRevision")
               VALUES (gen_random_uuid()::text, {service_id}, 'queued', NULL, NULL, {user_id}, NULL, {env_revision})
               RETURNING *"#
        )
        .insert_returning_as::<Deployment>()
        .await?
        .ok_or_else(|| laravel::Error::msg("Deployment tidak tersimpan."))?;

        jobs::enqueue(
            BUILD_JOB,
            &serde_json::json!({
                "deploymentId": deployment.id,
                "serviceId": service_id,
            }),
        )
        .await?;

        db::query!(r#"UPDATE "service" SET "status" = 'deploying' WHERE "id" = {service_id}"#)
            .update()
            .await?;

        Ok(deployment)
    })
    .await?;

    audit::record(
        "deployment.triggered",
        organization_id,
        Some(user_id),
        None,
        serde_json::json!({ "serviceId": service_id, "deploymentId": deployment.id }),
    )
    .await?;

    Ok(deployment.into())
}

/// Deterministic image tag, so the runtime can find the exact image a
/// Deployment produced even when the Build never reported one.
pub fn image_tag(service_id: &str, deployment_id: &str) -> String {
    format!("stealth/service-{service_id}:{deployment_id}")
}

async fn mark_failed(deployment_id: &str, message: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "deployment"
           SET "status" = 'failed', "errorMessage" = {message}, "finishedAt" = now()
           WHERE "id" = {deployment_id} AND "status" IN ('queued','building','deploying')"#
    )
    .update()
    .await?;

    db::query!(
        r#"UPDATE "service" s
           SET "status" = CASE
             WHEN EXISTS (
               SELECT 1 FROM "deployment" d
               WHERE d."serviceId" = s."id" AND d."status" = 'running'
             ) THEN 'running'
             ELSE 'not_deployed'
           END
           WHERE s."id" = (SELECT "serviceId" FROM "deployment" WHERE "id" = {deployment_id})
             AND s."status" = 'deploying'"#
    )
    .update()
    .await?;

    Ok(())
}

async fn mark_cancelled(deployment_id: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "deployment"
           SET "status" = 'cancelled', "finishedAt" = now()
           WHERE "id" = {deployment_id} AND "status" IN ('queued','building','deploying')"#
    )
    .update()
    .await?;

    db::query!(
        r#"UPDATE "job" SET "status" = 'cancelled', "lockedAt" = NULL
           WHERE "payload"->>'deploymentId' = {deployment_id}
             AND "status" IN ('queued','running')"#
    )
    .update()
    .await?;

    db::query!(
        r#"UPDATE "service" s
           SET "status" = CASE
             WHEN EXISTS (
               SELECT 1 FROM "deployment" d
               WHERE d."serviceId" = s."id" AND d."status" = 'running'
             ) THEN 'running'
             ELSE 'not_deployed'
           END
           WHERE s."id" = (SELECT "serviceId" FROM "deployment" WHERE "id" = {deployment_id})
             AND s."status" = 'deploying'"#
    )
    .update()
    .await?;

    Ok(())
}

/// Cancels a Deployment that has not taken traffic yet. The agent gets the
/// chance to stop the Build and remove leftovers; the Control Plane marks the
/// row `cancelled` even when the node cannot be reached, because a cancelled
/// row is what keeps the worker from starting the Build.
pub async fn cancel(organization_id: &str, deployment_id: &str, user_id: &str) -> laravel::Result<DeploymentSummary> {
    let found = db::query!(
        r#"SELECT d.* FROM "deployment" d
           JOIN "service" s ON s."id" = d."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id} AND d."id" = {deployment_id}"#
    )
    .select_one_as::<Deployment>()
    .await?
    .or_abort(404)?;

    if found.status != "queued" && found.status != "building" {
        return Err(
            DeploymentConflict("Hanya Deployment yang masih antre atau build yang bisa dibatalkan.".into()).into(),
        );
    }

    let image_ref = found
        .image_ref
        .clone()
        .unwrap_or_else(|| image_tag(&found.service_id, &found.id));

    if let Some(node) = nodes::healthy().await? {
        let request = node_agent::CancelRequest {
            service_id: found.service_id.clone(),
            image_ref,
        };
        let _ = node_agent::cancel_deployment(&node, &found.id, &request).await;
    }

    mark_cancelled(&found.id).await?;

    audit::record(
        "deployment.cancelled",
        organization_id,
        Some(user_id),
        None,
        serde_json::json!({ "serviceId": found.service_id, "deploymentId": found.id }),
    )
    .await?;

    get(organization_id, deployment_id).await
}

/// Runs one `deployment.build` Job: build the image, then start it. Returns
/// `Ok((status, message))`; a failure is recorded on the Deployment instead of
/// being turned into a retry, because a retried Build would need the same
/// repository checkout again and the row is the user-visible truth.
pub async fn run_build_job(job: &jobs::Job) -> laravel::Result<(String, String)> {
    let deployment_id = job.payload["deploymentId"]
        .as_str()
        .ok_or_else(|| laravel::Error::msg("Build Job tidak punya deploymentId."))?
        .to_owned();

    let details = db::query!(
        r#"SELECT d."serviceId", d."status", d."commitSha", s."repoUrl", s."branch",
                  s."dockerfilePath", s."containerPort", s."healthPath", s."platformHostname",
                  s."cpuLimit"::float8 AS "cpuLimit", s."memoryLimitMb", s."projectId",
                  p."organizationId"
           FROM "deployment" d
           JOIN "service" s ON s."id" = d."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           WHERE d."id" = {deployment_id}"#
    )
    .select_one_as::<BuildDetails>()
    .await?
    .ok_or_else(|| laravel::Error::msg("Deployment tidak ditemukan."))?;

    // The user may have cancelled while the Job sat in the queue.
    if details.status == "cancelled" {
        return Ok(("cancelled".into(), String::new()));
    }

    db::query!(
        r#"UPDATE "deployment" SET "status" = 'building', "startedAt" = COALESCE("startedAt", now())
           WHERE "id" = {deployment_id} AND "status" = 'queued'"#
    )
    .update()
    .await?;

    let node = match nodes::healthy().await? {
        Some(node) => node,
        None => {
            let message = "Node Agent tidak bisa dihubungi, jadi Build tidak dimulai.";
            mark_failed(&deployment_id, message).await?;
            return Ok(("failed".into(), message.into()));
        }
    };

    let tag = image_tag(&details.service_id, &deployment_id);
    let request = node_agent::BuildRequest {
        build_id: deployment_id.clone(),
        repo_url: details.repo_url.clone(),
        branch: details.branch.clone(),
        dockerfile_path: details.dockerfile_path.clone(),
        image_tag: tag.clone(),
        container_port: Some(details.container_port),
        commit_sha: details.commit_sha.clone(),
    };

    match node_agent::start_build(&node, &request).await {
        node_agent::Reply::Accepted(_) => {}
        node_agent::Reply::Refused(status) => {
            let message = format!("Node Agent menolak Build ({status}).");
            mark_failed(&deployment_id, &message).await?;
            return Ok(("failed".into(), message));
        }
        node_agent::Reply::Unreachable => {
            let message = "Node Agent tidak bisa dihubungi, jadi Build tidak dimulai.";
            mark_failed(&deployment_id, message).await?;
            return Ok(("failed".into(), message.into()));
        }
    }

    let build = match wait_for_build(&node, &deployment_id).await {
        Some(build) => build,
        None => {
            let message = "Node Agent tidak melaporkan hasil Build.";
            mark_failed(&deployment_id, message).await?;
            return Ok(("failed".into(), message.into()));
        }
    };

    if build.status == "cancelled" {
        mark_cancelled(&deployment_id).await?;
        return Ok(("cancelled".into(), String::new()));
    }

    let image_ref = match (&build.status[..], build.image_ref) {
        ("succeeded", Some(image_ref)) => image_ref,
        _ => {
            let message = build.error.unwrap_or_else(|| "Build gagal.".to_owned());
            mark_failed(&deployment_id, &message).await?;
            return Ok(("failed".into(), message));
        }
    };

    let commit_sha = build.commit_sha.or(details.commit_sha.clone()).unwrap_or_default();

    db::query!(
        r#"UPDATE "deployment"
           SET "status" = 'deploying', "imageRef" = {image_ref}, "commitSha" = {commit_sha}
           WHERE "id" = {deployment_id} AND "status" = 'building'"#
    )
    .update()
    .await?;

    run_runtime(&node, &details, &image_ref, &deployment_id).await
}

async fn wait_for_build(node: &crate::models::Node, build_id: &str) -> Option<node_agent::Build> {
    for _ in 0..120 {
        match node_agent::read_build(node, build_id).await {
            node_agent::Reply::Accepted(build) => {
                if build.status != "running" {
                    return Some(build);
                }
            }
            node_agent::Reply::Refused(404) => return None,
            node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => return None,
        }

        laravel::task::sleep(2.seconds()).await;
    }

    None
}

async fn run_runtime(
    node: &crate::models::Node,
    details: &BuildDetails,
    image_ref: &str,
    deployment_id: &str,
) -> laravel::Result<(String, String)> {
    let mut variables = environment_variables::decrypt_all(&details.service_id)
        .await?
        .into_iter()
        .map(|(name, value)| node_agent::EnvironmentVariable { name, value })
        .collect::<Vec<_>>();

    // `DATABASE_URL` is platform-owned: a user value is reserved, and the real
    // one is built from the Project Database at deploy time.
    if let Some(url) = databases::deployment_database_url(&details.project_id).await? {
        variables.push(node_agent::EnvironmentVariable {
            name: "DATABASE_URL".to_owned(),
            value: url,
        });
    }

    let volume = volumes::load_deployment_volume(&details.service_id).await?;

    let request = node_agent::DeployRequest {
        deployment_id: deployment_id.to_owned(),
        service_id: details.service_id.clone(),
        project_id: details.project_id.clone(),
        organization_id: details.organization_id.clone(),
        hostname: details.platform_hostname.clone(),
        image_ref: image_ref.to_owned(),
        container_port: details.container_port,
        health_path: details.health_path.clone(),
        cpu_limit: Some(details.cpu_limit),
        memory_limit_mb: details.memory_limit_mb,
        environment_variables: variables,
        volume,
    };

    let result = match node_agent::deploy(node, &request).await {
        node_agent::Reply::Accepted(result) => result,
        node_agent::Reply::Refused(status) => {
            let message = format!("Node Agent menolak Deploy ({status}).");
            mark_failed(deployment_id, &message).await?;
            return Ok(("failed".into(), message));
        }
        node_agent::Reply::Unreachable => {
            let message = "Node Agent tidak bisa dihubungi saat Deploy.";
            mark_failed(deployment_id, message).await?;
            return Ok(("failed".into(), message.into()));
        }
    };

    if result.status == "running" {
        db::query!(
            r#"UPDATE "deployment"
               SET "status" = 'running', "finishedAt" = now()
               WHERE "id" = {deployment_id} AND "status" = 'deploying'"#
        )
        .update()
        .await?;

        let service_id = &details.service_id;
        db::query!(
            r#"UPDATE "service" SET "status" = 'running'
               WHERE "id" = {service_id} AND "status" = 'deploying'"#
        )
        .update()
        .await?;

        return Ok(("running".into(), String::new()));
    }

    let message = result.error.unwrap_or_else(|| "Deploy gagal.".to_owned());
    mark_failed(deployment_id, &message).await?;
    Ok(("failed".into(), message))
}

#[derive(Debug, laravel::db::FromRow)]
struct BuildDetails {
    #[db(rename = "serviceId")]
    service_id: String,
    status: String,
    #[db(rename = "commitSha")]
    commit_sha: Option<String>,
    #[db(rename = "repoUrl")]
    repo_url: String,
    branch: String,
    #[db(rename = "dockerfilePath")]
    dockerfile_path: String,
    #[db(rename = "containerPort")]
    container_port: i32,
    #[db(rename = "healthPath")]
    health_path: Option<String>,
    #[db(rename = "platformHostname")]
    platform_hostname: String,
    #[db(rename = "cpuLimit")]
    cpu_limit: f64,
    #[db(rename = "memoryLimitMb")]
    memory_limit_mb: i32,
    #[db(rename = "projectId")]
    project_id: String,
    #[db(rename = "organizationId")]
    organization_id: String,
}

/// Closes out the Deployment behind a Job that ran out of attempts or was left
/// running by a dead worker. Without this the row would stay `building` or
/// `deploying` forever, because no other pass moves a Deployment.
pub async fn fail_stale(job: &jobs::Job) -> laravel::Result<()> {
    if let Some(deployment_id) = job.payload["deploymentId"].as_str() {
        mark_failed(deployment_id, "Worker berhenti sebelum percobaan terakhir selesai.").await?;
    }

    Ok(())
}
