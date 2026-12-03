//! The Storage feature gives every Project a bucket on one shared MinIO server.
//! Only the Node Agent holds the server's admin credentials, so the Control
//! Plane asks the agent to create, inspect, and remove buckets.
//!
//! Port of `agent/internal/runtime/storage.go`.

use std::path::PathBuf;
use std::sync::LazyLock;

use regex::Regex;
use serde::Deserialize;
use tokio::fs;

use super::caddy::Route;
use super::{
    MAX_STORAGE_QUOTA_MB, Manager, RuntimeError, RuntimeResult, StorageBucketRemoval,
    StorageBucketRequest, StorageBucketState,
};
use crate::exec::Options;

const STORAGE_ALIAS: &str = "stealth-storage";
const STORAGE_ENDPOINT: &str = "http://minio:9000";
const STORAGE_UPSTREAM: &str = "minio:9000";

const STORAGE_STATUS_READY: &str = "ready";

static STORAGE_BUCKET_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^sb-[a-z0-9]{24}$").expect("storage bucket regex"));

#[derive(Debug, Deserialize)]
struct StorageUserMessage {
    #[serde(rename = "accessKey", default)]
    access_key: String,
    #[serde(rename = "policyName", default)]
    policy_name: String,
}

#[derive(Debug, Deserialize)]
struct StorageUsageMessage {
    #[serde(default)]
    size: i64,
}

impl Manager {
    /// Installs the public S3 hostname once. It is safe to call before MinIO is
    /// up: Caddy can hold a route whose upstream starts later.
    pub async fn ensure_storage_route(&self) -> RuntimeResult<()> {
        let hostname = {
            let storage = self.storage.lock().await;
            storage.hostname.clone()
        };
        if hostname.is_empty() {
            return Ok(());
        }

        self.router
            .put_route(Route {
                hostname,
                upstream: STORAGE_UPSTREAM.to_owned(),
                ..Route::default()
            })
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))
    }

    /// Creates the bucket, its hard quota, its dedicated IAM user, and the
    /// bucket-scoped policy. Repeating the call is idempotent.
    pub(crate) async fn provision_storage_bucket_state(
        &self,
        request: StorageBucketRequest,
    ) -> RuntimeResult<StorageBucketState> {
        validate_storage_bucket_request(&request)?;

        self.ensure_storage().await?;

        self.provision_storage_inner(&request).await
    }

    async fn provision_storage_inner(
        &self,
        request: &StorageBucketRequest,
    ) -> RuntimeResult<StorageBucketState> {
        let secrets = self
            .storage_secrets(&[request.access_key.clone(), request.secret_key.clone()])
            .await;
        let target = format!("{STORAGE_ALIAS}/{}", request.bucket_name);

        self.run_mc("", &secrets, &["mb", "--ignore-existing", &target])
            .await?;
        self.run_mc(
            "",
            &secrets,
            &[
                "quota",
                "set",
                &target,
                "--size",
                &format!("{}MiB", request.quota_mb),
            ],
        )
        .await?;

        let policy_name = storage_policy_name(&request.bucket_name);
        let policy_path = self.write_storage_policy(&request.bucket_name).await?;
        let policy_arg = policy_path.to_string_lossy().into_owned();
        let policy_result = self
            .run_mc(
                "",
                &secrets,
                &[
                    "admin",
                    "policy",
                    "create",
                    STORAGE_ALIAS,
                    &policy_name,
                    &policy_arg,
                ],
            )
            .await;
        let _ = fs::remove_file(&policy_path).await;
        if let Err(error) = policy_result {
            if !storage_already_exists(&error) {
                return Err(error);
            }
        }

        // `mc admin user add` reads both keys from stdin when they are omitted
        // from the arguments, so neither key appears in the process list.
        let user_keys = format!("{}\n{}\n", request.access_key, request.secret_key);
        self.run_mc(
            &user_keys,
            &secrets,
            &["admin", "user", "add", STORAGE_ALIAS],
        )
        .await?;
        self.run_mc(
            "",
            &secrets,
            &[
                "admin",
                "policy",
                "attach",
                STORAGE_ALIAS,
                &policy_name,
                "--user",
                &request.access_key,
            ],
        )
        .await?;

        let permission = if request.public { "download" } else { "none" };
        self.run_mc("", &secrets, &["anonymous", "set", permission, &target])
            .await?;

        self.remember_storage_user(&request.bucket_name, &request.access_key)
            .await;

        Ok(StorageBucketState {
            status: STORAGE_STATUS_READY.to_owned(),
            healthy: true,
            public: request.public,
            usage_mb: 0,
            quota_mb: request.quota_mb,
        })
    }

    /// Checks that the bucket exists and that MinIO is answering, then measures
    /// its usage. A usage measurement failure is not a bucket failure.
    pub(crate) async fn get_storage_bucket_state(
        &self,
        bucket_id: &str,
        quota_mb: i32,
    ) -> RuntimeResult<StorageBucketState> {
        if !STORAGE_BUCKET_NAME.is_match(bucket_id) {
            return Err(RuntimeError::UnknownStorageBucket);
        }
        if !(1..=MAX_STORAGE_QUOTA_MB).contains(&quota_mb) {
            return Err(RuntimeError::InvalidStorageBucket(format!(
                "invalid storage bucket request: quotaMb must be between 1 and {MAX_STORAGE_QUOTA_MB}"
            )));
        }
        self.ensure_storage().await?;

        let target = format!("{STORAGE_ALIAS}/{bucket_id}");
        if let Err(error) = self
            .run_mc("", &self.storage_secrets(&[]).await, &["stat", &target])
            .await
        {
            if storage_missing(&error) {
                return Err(RuntimeError::UnknownStorageBucket);
            }
            return Err(error);
        }

        Ok(StorageBucketState {
            status: STORAGE_STATUS_READY.to_owned(),
            healthy: true,
            public: self.storage_public(&target).await,
            usage_mb: self.storage_usage_mb(&target).await,
            quota_mb,
        })
    }

    /// Deletes the bucket, the tenant IAM user, and the policy. Each step
    /// tolerates an object that is already gone.
    pub(crate) async fn remove_storage_bucket_state(
        &self,
        bucket_id: &str,
    ) -> RuntimeResult<StorageBucketRemoval> {
        let mut result = StorageBucketRemoval {
            bucket_id: bucket_id.to_owned(),
            removed: false,
        };
        if !STORAGE_BUCKET_NAME.is_match(bucket_id) {
            return Ok(result);
        }
        self.ensure_storage().await?;

        let secrets = self.storage_secrets(&[]).await;
        let target = format!("{STORAGE_ALIAS}/{bucket_id}");
        let policy_name = storage_policy_name(bucket_id);

        match self.run_mc("", &secrets, &["rb", "--force", &target]).await {
            Ok(_) => result.removed = true,
            Err(error) if storage_missing(&error) => {}
            Err(error) => return Err(error),
        }

        for access_key in self.storage_users(bucket_id).await {
            match self
                .run_mc(
                    "",
                    &secrets,
                    &["admin", "user", "remove", STORAGE_ALIAS, &access_key],
                )
                .await
            {
                Ok(_) => result.removed = true,
                Err(error) if storage_missing(&error) => {}
                Err(error) => return Err(error),
            }
        }

        match self
            .run_mc(
                "",
                &secrets,
                &["admin", "policy", "remove", STORAGE_ALIAS, &policy_name],
            )
            .await
        {
            Ok(_) => result.removed = true,
            Err(error) if storage_missing(&error) => {}
            Err(error) => return Err(error),
        }

        self.forget_storage_user(bucket_id).await;

        Ok(result)
    }

    /// Configures an isolated mc alias and checks that MinIO answers.
    async fn ensure_storage(&self) -> RuntimeResult<()> {
        let (root_user, root_password) = {
            let storage = self.storage.lock().await;
            (storage.root_user.clone(), storage.root_password.clone())
        };

        if root_user.is_empty() || root_password.is_empty() {
            return Err(RuntimeError::InvalidStorageBucket(
                "invalid storage bucket request: the MinIO admin credentials are not configured"
                    .to_owned(),
            ));
        }
        // Both keys are fed to mc through stdin; a newline would turn one key
        // into two prompt answers.
        if root_user.chars().any(|char| matches!(char, '\r' | '\n'))
            || root_password
                .chars()
                .any(|char| matches!(char, '\r' | '\n'))
        {
            return Err(RuntimeError::InvalidStorageBucket(
                "invalid storage bucket request: the MinIO admin credentials contain a newline"
                    .to_owned(),
            ));
        }

        let secrets = self.storage_secrets(&[]).await;
        let keys = format!("{root_user}\n{root_password}\n");
        self.run_mc(
            &keys,
            &secrets,
            &[
                "alias",
                "set",
                STORAGE_ALIAS,
                STORAGE_ENDPOINT,
                "--api",
                "S3v4",
                "--path",
                "on",
            ],
        )
        .await?;
        self.run_mc("", &secrets, &["ready", STORAGE_ALIAS]).await?;

        Ok(())
    }

    /// Executes one mc command with an isolated config directory. Secrets are
    /// passed only through stdin, and any secret that still shows up in the
    /// output is replaced before the error reaches the API handler.
    async fn run_mc(
        &self,
        stdin: &str,
        secrets: &[String],
        args: &[&str],
    ) -> RuntimeResult<String> {
        let executor = self.executor.clone().ok_or_else(|| {
            RuntimeError::InvalidStorageBucket(
                "invalid storage bucket request: the agent has no command executor".to_owned(),
            )
        })?;

        let config_dir = self.storage_config_dir().await.join(".mc");
        fs::create_dir_all(&config_dir).await.map_err(|error| {
            RuntimeError::Other(format!("prepare the mc config directory: {error}"))
        })?;

        let binary = std::env::var("MC_BIN")
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "mc".to_owned());
        let mut full_args = vec![
            "--config-dir".to_owned(),
            config_dir.to_string_lossy().into_owned(),
            "--no-color".to_owned(),
        ];
        full_args.extend(args.iter().map(|arg| (*arg).to_owned()));

        let mut options = Options::new(binary).args(full_args);
        if !stdin.is_empty() {
            options = options.stdin(stdin.to_owned());
        }

        match executor.output(options).await {
            Ok(output) => Ok(output),
            Err(error) => Err(RuntimeError::Other(format!(
                "mc {}: {error}: {}",
                args.join(" "),
                redact_storage_secrets(error.stdout(), secrets)
            ))),
        }
    }

    /// The work directory holding policy files and mc's config.
    async fn storage_config_dir(&self) -> PathBuf {
        let dir = self.storage.lock().await.dir.clone();
        if dir.is_empty() {
            return std::env::temp_dir().join("stealth-agent-storage");
        }

        PathBuf::from(dir)
    }

    /// Every value that must never reach a log or an error.
    async fn storage_secrets(&self, extra: &[String]) -> Vec<String> {
        let mut secrets = Vec::with_capacity(extra.len() + 2);
        {
            let storage = self.storage.lock().await;
            if !storage.root_user.is_empty() {
                secrets.push(storage.root_user.clone());
            }
            if !storage.root_password.is_empty() {
                secrets.push(storage.root_password.clone());
            }
        }
        secrets.extend(extra.iter().cloned());

        secrets
    }

    /// Writes a bucket-scoped policy. The caller removes the file once
    /// `mc admin policy create` has consumed it.
    async fn write_storage_policy(&self, bucket_name: &str) -> RuntimeResult<PathBuf> {
        let dir = self.storage_config_dir().await;
        fs::create_dir_all(&dir).await.map_err(|error| {
            RuntimeError::Other(format!("prepare the Storage work directory: {error}"))
        })?;

        let path = dir.join(format!("policy-{}.json", uuid::Uuid::new_v4()));
        let policy = serde_json::json!({
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
                    "Resource": [format!("arn:aws:s3:::{bucket_name}")],
                },
                {
                    "Effect": "Allow",
                    "Action": [
                        "s3:GetObject",
                        "s3:PutObject",
                        "s3:DeleteObject",
                        "s3:GetObjectVersion",
                        "s3:DeleteObjectVersion",
                    ],
                    "Resource": [format!("arn:aws:s3:::{bucket_name}/*")],
                },
                {
                    "Effect": "Allow",
                    "Action": ["s3:ListAllMyBuckets"],
                    "Resource": ["arn:aws:s3:::*"],
                },
            ],
        });
        let raw = serde_json::to_vec(&policy)
            .map_err(|error| RuntimeError::Other(format!("write the Storage policy: {error}")))?;
        fs::write(&path, raw)
            .await
            .map_err(|error| RuntimeError::Other(format!("write the Storage policy: {error}")))?;

        Ok(path)
    }

    /// Reads the bucket's anonymous policy. A parse failure means "private".
    async fn storage_public(&self, target: &str) -> bool {
        let output = match self
            .run_mc(
                "",
                &self.storage_secrets(&[]).await,
                &["--json", "anonymous", "get", target],
            )
            .await
        {
            Ok(output) => output,
            Err(_) => return false,
        };

        output.contains("\"s3:GetObject\"") && output.contains("\"Allow\"")
    }

    /// Sums `mc du --json` sizes and rounds up to whole MiB.
    async fn storage_usage_mb(&self, target: &str) -> i64 {
        let output = match self
            .run_mc(
                "",
                &self.storage_secrets(&[]).await,
                &["--json", "du", target],
            )
            .await
        {
            Ok(output) => output,
            Err(_) => return 0,
        };

        let mut bytes: i64 = 0;
        for line in output.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let Ok(message) = serde_json::from_str::<StorageUsageMessage>(line) else {
                return 0;
            };
            bytes += message.size;
        }
        if bytes <= 0 {
            return 0;
        }

        (bytes + 1024 * 1024 - 1) / (1024 * 1024)
    }

    /// Returns the access keys attached to the bucket's policy. The in-memory
    /// map covers the normal case; listing MinIO's users covers a delete after
    /// an agent restart.
    async fn storage_users(&self, bucket_id: &str) -> Vec<String> {
        let policy_name = storage_policy_name(bucket_id);
        let mut seen = std::collections::HashSet::new();
        let mut users = Vec::with_capacity(2);

        {
            let storage = self.storage.lock().await;
            if let Some(access_key) = storage.users_by_bucket.get(bucket_id) {
                if !access_key.is_empty() && seen.insert(access_key.clone()) {
                    users.push(access_key.clone());
                }
            }
        }

        if let Ok(output) = self
            .run_mc(
                "",
                &self.storage_secrets(&[]).await,
                &["--json", "admin", "user", "list", STORAGE_ALIAS],
            )
            .await
        {
            for line in output.lines() {
                let Ok(message) = serde_json::from_str::<StorageUserMessage>(line) else {
                    continue;
                };
                if message.policy_name != policy_name
                    || message.access_key.is_empty()
                    || seen.contains(&message.access_key)
                {
                    continue;
                }
                seen.insert(message.access_key.clone());
                users.push(message.access_key);
            }
        }

        users
    }

    async fn remember_storage_user(&self, bucket_id: &str, access_key: &str) {
        let mut storage = self.storage.lock().await;
        storage
            .users_by_bucket
            .insert(bucket_id.to_owned(), access_key.to_owned());
    }

    async fn forget_storage_user(&self, bucket_id: &str) {
        let mut storage = self.storage.lock().await;
        storage.users_by_bucket.remove(bucket_id);
    }
}

fn validate_storage_bucket_request(request: &StorageBucketRequest) -> RuntimeResult<()> {
    if !STORAGE_BUCKET_NAME.is_match(&request.bucket_name) {
        return Err(RuntimeError::InvalidStorageBucket(
            "invalid storage bucket request: bucketName is not valid".to_owned(),
        ));
    }
    if request.access_key.trim().is_empty()
        || request
            .access_key
            .chars()
            .any(|char| matches!(char, '\r' | '\n'))
        || request.access_key.len() > 128
    {
        return Err(RuntimeError::InvalidStorageBucket(
            "invalid storage bucket request: accessKey is not valid".to_owned(),
        ));
    }
    if request.secret_key.trim().is_empty()
        || request
            .secret_key
            .chars()
            .any(|char| matches!(char, '\r' | '\n'))
        || request.secret_key.len() > 256
    {
        return Err(RuntimeError::InvalidStorageBucket(
            "invalid storage bucket request: secretKey is not valid".to_owned(),
        ));
    }
    if !(1..=MAX_STORAGE_QUOTA_MB).contains(&request.quota_mb) {
        return Err(RuntimeError::InvalidStorageBucket(format!(
            "invalid storage bucket request: quotaMb must be between 1 and {MAX_STORAGE_QUOTA_MB}"
        )));
    }

    Ok(())
}

fn storage_policy_name(bucket_name: &str) -> String {
    format!("{bucket_name}-policy")
}

/// Reduces known credentials to `***`. Short values are skipped so a
/// one-character setting cannot erase unrelated output.
fn redact_storage_secrets(output: &str, secrets: &[String]) -> String {
    let mut output = output.to_owned();
    for secret in secrets {
        if secret.len() < 4 {
            continue;
        }
        output = output.replace(secret, "***");
    }

    output.trim().to_owned()
}

fn storage_already_exists(error: &RuntimeError) -> bool {
    error.to_string().to_lowercase().contains("already exist")
}

fn storage_missing(error: &RuntimeError) -> bool {
    let message = error.to_string().to_lowercase();
    [
        "does not exist",
        "not found",
        "no such bucket",
        "bucket not found",
        "unknown user",
    ]
    .iter()
    .any(|phrase| message.contains(phrase))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_bucket_requests() {
        let request = StorageBucketRequest {
            bucket_name: "sb-0123456789abcdef01234567".to_owned(),
            access_key: "access".to_owned(),
            secret_key: "secret".to_owned(),
            public: false,
            quota_mb: 1024,
        };
        assert!(validate_storage_bucket_request(&request).is_ok());

        let mut invalid = request.clone();
        invalid.bucket_name = "nope".to_owned();
        assert!(validate_storage_bucket_request(&invalid).is_err());
    }

    #[test]
    fn redacts_long_secrets() {
        assert_eq!(
            redact_storage_secrets("key=secret-value", &["secret-value".to_owned()]),
            "key=***"
        );
        assert_eq!(redact_storage_secrets("abc", &["a".to_owned()]), "abc");
    }
}
