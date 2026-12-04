use laravel::db;
use laravel::errors::Status;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::config::platform::Platform;
use crate::models::StorageBucket;
use crate::platform::audit;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::projects;
use crate::platform::quota::{self, Quotas};
use crate::platform::secrets;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketSummary {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub object_name: String,
    pub public: bool,
    pub status: String,
    pub quota_mb: i32,
    pub usage_mb: Option<i64>,
    pub healthy: bool,
    pub endpoint: String,
    pub access_key: String,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStorage {
    pub buckets: Vec<BucketSummary>,
    pub endpoint: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketSecret {
    pub access_key: String,
    pub secret_key: String,
}

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidBucket(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not provision the Bucket. Coba lagi saat node sehat.")]
#[status(502)]
pub struct ProvisioningFailed;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not remove the Bucket. Coba lagi saat node sehat.")]
#[status(502)]
pub struct RemovalFailed;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidBucket(message.into()))
}

fn endpoint() -> String {
    let domain = laravel::config()
        .section::<Platform>()
        .platform_domain
        .trim()
        .trim_matches('.')
        .to_owned();
    let domain = if domain.is_empty() {
        "localhost".to_owned()
    } else {
        domain
    };

    format!("https://s3.{domain}")
}

/// DNS-compatible bucket names: 3-63 lowercase letters, digits and dashes.
pub fn normalize_name(value: &str) -> laravel::Result<String> {
    let name = value.trim();
    let valid = (3..=63).contains(&name.len())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !name.starts_with('-')
        && !name.ends_with('-');

    if !valid {
        return Err(invalid(
            "Nama Bucket harus 3-63 huruf kecil, angka, atau tanda hubung, dan tidak diawali/diakhiri tanda hubung.",
        ));
    }

    Ok(name.to_owned())
}

fn normalize_quota(value: Option<i32>) -> laravel::Result<i32> {
    let value = value.unwrap_or(Quotas::BUCKET_STORAGE_MB);
    if !(1..=Quotas::BUCKET_STORAGE_MB).contains(&value) {
        return Err(invalid(format!(
            "Kuota Bucket harus antara 1 dan {} MB.",
            Quotas::BUCKET_STORAGE_MB
        )));
    }
    Ok(value)
}

fn object_names(bucket_id: &str) -> (String, String) {
    let short: String = bucket_id.chars().filter(|c| *c != '-').collect();
    (
        format!("sb-{}", &short[..short.len().min(24)]),
        format!("ak{}", &short[..short.len().min(16)]),
    )
}

fn random_secret() -> laravel::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| laravel::Error::msg("Tidak bisa membuat secret key Bucket."))?;
    Ok(hex::encode(bytes))
}

async fn measure(bucket: &StorageBucket) -> laravel::Result<(Option<i64>, bool, String)> {
    let Some(node) = nodes::healthy().await? else {
        return Ok((None, false, bucket.status.clone()));
    };

    match node_agent::read_storage_bucket(&node, &bucket.object_name, bucket.quota_mb).await {
        node_agent::Reply::Accepted(state) => Ok((Some(state.usage_mb), state.healthy, state.status)),
        node_agent::Reply::Refused(404) => Ok((Some(0), false, "failed".to_owned())),
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => Ok((None, false, bucket.status.clone())),
    }
}

fn to_summary(bucket: StorageBucket, usage_mb: Option<i64>, healthy: bool, status: String) -> BucketSummary {
    BucketSummary {
        id: bucket.id,
        project_id: bucket.project_id,
        name: bucket.name,
        object_name: bucket.object_name,
        public: bucket.public,
        status,
        quota_mb: bucket.quota_mb,
        usage_mb,
        healthy,
        endpoint: endpoint(),
        access_key: bucket.access_key,
        created_at: bucket.created_at,
        updated_at: bucket.updated_at,
    }
}

async fn summarize(bucket: StorageBucket) -> laravel::Result<BucketSummary> {
    let (usage_mb, healthy, status) = measure(&bucket).await?;

    Ok(to_summary(bucket, usage_mb, healthy, status))
}

pub async fn get_project_storage(organization_id: &str, project_id: &str) -> laravel::Result<ProjectStorage> {
    projects::get(organization_id, project_id).await?;

    let buckets = StorageBucket::query()
        .filter(StorageBucket::project_id.eq(project_id))
        .order_by(StorageBucket::name)
        .get()
        .await?;

    let mut summaries = Vec::with_capacity(buckets.len());
    for bucket in buckets {
        summaries.push(summarize(bucket).await?);
    }

    Ok(ProjectStorage {
        buckets: summaries,
        endpoint: endpoint(),
    })
}

pub async fn create_bucket(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    name: &str,
    public: bool,
    quota_mb: Option<i32>,
) -> laravel::Result<BucketSummary> {
    let name = normalize_name(name)?;
    let quota_mb = normalize_quota(quota_mb)?;
    projects::get(organization_id, project_id).await?;

    let id = str::uuid().to_string();
    let (object_name, access_key) = object_names(&id);
    let secret_key = random_secret()?;
    let encrypted_secret_key = secrets::encrypt(&secret_key)?;

    let bucket = db::transaction(async |_| {
        // The quota count and the insert must see the same snapshot, or two
        // concurrent requests can both observe a free slot. The lock is per
        // Project, so unrelated Projects still create Buckets in parallel.
        let lock_key = format!("bucket-quota:{project_id}");
        db::query!(r#"SELECT pg_advisory_xact_lock(hashtext({lock_key}))"#)
            .statement()
            .await?;

        quota::assert_bucket_slot(project_id).await?;

        db::query!(
            r#"INSERT INTO "storage_bucket"
                 ("id", "projectId", "name", "objectName", "accessKey",
                  "encryptedSecretKey", "public", "quotaMb", "status")
               VALUES ({id}, {project_id}, {name}, {object_name}, {access_key},
                       {encrypted_secret_key}, {public}, {quota_mb}, 'provisioning')
               RETURNING *"#
        )
        .insert_returning_as::<StorageBucket>()
        .await?
        .ok_or_else(|| laravel::Error::msg("Bucket tidak tersimpan."))
    })
    .await?;

    let provisioned = match nodes::healthy().await? {
        Some(node) => {
            let request = node_agent::StorageBucketRequest {
                bucket_name: object_name.clone(),
                access_key: access_key.clone(),
                secret_key: secret_key.clone(),
                public,
                quota_mb,
            };
            node_agent::ensure_storage_bucket(&node, &object_name, &request).await
        }
        None => node_agent::Reply::Unreachable,
    };

    match provisioned {
        node_agent::Reply::Accepted(state) => {
            let id = &bucket.id;
            let status = &state.status;
            db::query!(r#"UPDATE "storage_bucket" SET "status" = {status} WHERE "id" = {id}"#)
                .update()
                .await?;
        }
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            let id = &bucket.id;
            let _ = db::query!(r#"DELETE FROM "storage_bucket" WHERE "id" = {id}"#)
                .delete()
                .await;
            return Err(ProvisioningFailed.into());
        }
    }

    audit::record(
        "storage.bucket_created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": project_id,
            "bucketId": bucket.id,
            "name": bucket.name,
            "public": public,
            "quotaMb": quota_mb,
        }),
    )
    .await?;

    reload(project_id, &bucket.id).await
}

async fn reload(project_id: &str, bucket_id: &str) -> laravel::Result<BucketSummary> {
    let bucket = StorageBucket::query()
        .filter(StorageBucket::project_id.eq(project_id) & StorageBucket::id.eq(bucket_id))
        .first()
        .await?
        .or_abort(404)?;

    summarize(bucket).await
}

pub async fn delete_bucket(
    organization_id: &str,
    project_id: &str,
    bucket_id: &str,
    actor_user_id: &str,
    confirmation: &str,
) -> laravel::Result<()> {
    projects::get(organization_id, project_id).await?;

    let bucket = StorageBucket::query()
        .filter(StorageBucket::project_id.eq(project_id) & StorageBucket::id.eq(bucket_id))
        .first()
        .await?
        .or_abort(404)?;
    if confirmation.trim() != bucket.name {
        return Err(invalid(format!(
            "Ketik \"{}\" dengan tepat untuk konfirmasi.",
            bucket.name
        )));
    }

    let removed = match nodes::healthy().await? {
        Some(node) => node_agent::remove_storage_bucket(&node, &bucket.object_name).await,
        None => node_agent::Reply::Unreachable,
    };

    match removed {
        node_agent::Reply::Accepted(_) | node_agent::Reply::Refused(404) => {}
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            return Err(RemovalFailed.into());
        }
    }

    let id = &bucket.id;
    db::query!(r#"DELETE FROM "storage_bucket" WHERE "id" = {id} AND "projectId" = {project_id}"#)
        .delete()
        .await?;

    audit::record(
        "storage.bucket_deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project_id, "bucketId": bucket.id, "name": bucket.name }),
    )
    .await?;

    Ok(())
}

pub async fn reveal_secret(
    organization_id: &str,
    project_id: &str,
    bucket_id: &str,
    actor_user_id: &str,
) -> laravel::Result<BucketSecret> {
    projects::get(organization_id, project_id).await?;

    let bucket = StorageBucket::query()
        .filter(StorageBucket::project_id.eq(project_id) & StorageBucket::id.eq(bucket_id))
        .first()
        .await?
        .or_abort(404)?;

    audit::record(
        "storage.secret_revealed",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project_id, "bucketId": bucket.id, "name": bucket.name }),
    )
    .await?;

    Ok(BucketSecret {
        access_key: bucket.access_key,
        secret_key: secrets::decrypt(&bucket.encrypted_secret_key)?,
    })
}
