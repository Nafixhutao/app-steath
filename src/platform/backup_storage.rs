use std::path::{Path, PathBuf};

use laravel::http::client::StreamedResponse;
use laravel::stream::StreamExt;
use laravel::time::ToSpan;
use tokio::io::AsyncWriteExt;

use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

/// Where a Backup artifact lives. The spec prefers an S3-compatible bucket so a
/// lost VPS does not lose the Backups too; when credentials are absent the same
/// interface writes to local disk and the dashboard warns that the copy is not
/// durable.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Provider {
    S3,
    Local,
}

impl Provider {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::S3 => "s3",
            Self::Local => "local",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Config {
    pub endpoint: Option<String>,
    pub bucket: Option<String>,
    pub region: String,
    pub access_key_id: Option<String>,
    pub secret_access_key: Option<String>,
    pub local_dir: PathBuf,
}

impl Config {
    pub fn from_env() -> Self {
        Self {
            endpoint: env_non_empty("S3_ENDPOINT"),
            bucket: env_non_empty("S3_BUCKET"),
            region: env_non_empty("S3_REGION").unwrap_or_else(|| "us-east-1".to_owned()),
            access_key_id: env_non_empty("S3_ACCESS_KEY_ID"),
            secret_access_key: env_non_empty("S3_SECRET_ACCESS_KEY"),
            local_dir: env_non_empty("BACKUP_LOCAL_DIR").map(PathBuf::from).unwrap_or_else(|| {
                std::env::current_dir()
                    .unwrap_or_else(|_| PathBuf::from("."))
                    .join("backups")
            }),
        }
    }

    /// True when the environment carries everything an S3 upload needs.
    pub fn has_s3_credentials(&self) -> bool {
        self.endpoint.is_some()
            && self.bucket.is_some()
            && self.access_key_id.is_some()
            && self.secret_access_key.is_some()
    }

    pub fn provider(&self) -> Provider {
        if self.has_s3_credentials() {
            Provider::S3
        } else {
            Provider::Local
        }
    }
}

fn env_non_empty(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn signing_key(secret: &str, date_stamp: &str, region: &str) -> Vec<u8> {
    let date_key = hmac(format!("AWS4{secret}").as_bytes(), date_stamp.as_bytes());
    let region_key = hmac(&date_key, region.as_bytes());
    let service_key = hmac(&region_key, b"s3");
    hmac(&service_key, b"aws4_request")
}

/// Mutable, reusable store. S3 credentials are read once per call site; the
/// local store is a directory under the worker's working directory.
pub async fn put(key: &str, body: &[u8]) -> laravel::Result<()> {
    let config = Config::from_env();
    match config.provider() {
        Provider::S3 => s3_put(&config, key, body).await,
        Provider::Local => local_put(&config.local_dir, key, body).await,
    }
}

/// Streams a staged Backup file on disk into durable storage without loading
/// the artifact into memory.
pub async fn put_file(key: &str, src_path: &Path, payload_sha256_hex: &str) -> laravel::Result<()> {
    let config = Config::from_env();
    match config.provider() {
        Provider::S3 => s3_put_file(&config, key, src_path, payload_sha256_hex).await,
        Provider::Local => local_put_file(&config.local_dir, key, src_path).await,
    }
}

/// Path to a local Backup artifact on disk.
pub fn local_file_path(key: &str) -> laravel::Result<PathBuf> {
    let config = Config::from_env();
    safe_local_path(&config.local_dir, key)
}

/// Returns a unique temporary file path for staging Backup/Restore streams.
pub fn staging_path(prefix: &str, id: &str) -> PathBuf {
    let safe_id: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    std::env::temp_dir().join(format!("stealth-{prefix}-{safe_id}.tmp"))
}

/// Downloads a Backup artifact directly to `dest` on disk.
pub async fn download_to_file(key: &str, provider: Provider, dest: &Path) -> laravel::Result<()> {
    let config = Config::from_env();
    match provider {
        Provider::Local => {
            let source = safe_local_path(&config.local_dir, key)?;
            if let Some(parent) = dest.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            tokio::fs::copy(&source, dest).await?;
            Ok(())
        }
        Provider::S3 => {
            if !config.has_s3_credentials() {
                return Err(laravel::Error::msg(format!(
                    "Backup {key} ada di S3 tetapi kredensial S3 tidak dikonfigurasi."
                )));
            }
            s3_download_to_file(&config, key, dest).await
        }
    }
}

pub enum ArtifactStream {
    File(tokio::fs::File),
    Http(StreamedResponse),
}

/// Opens a Backup artifact for streaming downloads.
pub async fn open_stream(key: &str, provider: Provider) -> laravel::Result<ArtifactStream> {
    let config = Config::from_env();
    match provider {
        Provider::Local => {
            let source = safe_local_path(&config.local_dir, key)?;
            let file = tokio::fs::File::open(&source).await?;
            Ok(ArtifactStream::File(file))
        }
        Provider::S3 => {
            if !config.has_s3_credentials() {
                return Err(laravel::Error::msg(format!(
                    "Backup {key} ada di S3 tetapi kredensial S3 tidak dikonfigurasi."
                )));
            }
            let signed = sign(&config, "GET", key, &sha256_hex(b""), &[])?;
            let mut request = laravel::http::client::get(&signed.url).timeout(5.minutes());
            for (name, value) in &signed.headers {
                request = request.header(name, value);
            }
            let response = request.stream().await?;
            if !response.successful() {
                return Err(laravel::Error::msg(format!(
                    "S3 GET {key} gagal dengan status {}.",
                    response.status().as_u16()
                )));
            }
            Ok(ArtifactStream::Http(response))
        }
    }
}

pub async fn get(key: &str, provider: Provider) -> laravel::Result<Vec<u8>> {
    let config = Config::from_env();
    match provider {
        Provider::Local => local_get(&config.local_dir, key).await,
        Provider::S3 => {
            if !config.has_s3_credentials() {
                return Err(laravel::Error::msg(format!(
                    "Backup {key} ada di S3 tetapi kredensial S3 tidak dikonfigurasi."
                )));
            }
            s3_get(&config, key).await
        }
    }
}

pub async fn remove(key: &str, provider: Provider) -> laravel::Result<()> {
    let config = Config::from_env();
    match provider {
        Provider::Local => local_remove(&config.local_dir, key).await,
        Provider::S3 => {
            if !config.has_s3_credentials() {
                return Err(laravel::Error::msg(format!(
                    "Tidak bisa menghapus Backup S3 {key} tanpa kredensial S3."
                )));
            }
            s3_remove(&config, key).await
        }
    }
}

/// Resolves a storage key inside the local Backup directory. Keys are generated
/// by the platform, but rejecting `..` keeps a malformed row from escaping.
fn safe_local_path(dir: &Path, key: &str) -> laravel::Result<PathBuf> {
    if key.is_empty() || key.starts_with('/') || key.split('/').any(|part| part == "..") {
        return Err(laravel::Error::msg(format!(
            "Kunci penyimpanan Backup tidak valid: {key}"
        )));
    }

    Ok(dir.join(key))
}

async fn local_put(dir: &Path, key: &str, body: &[u8]) -> laravel::Result<()> {
    let target = safe_local_path(dir, key)?;
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::write(&target, body).await?;
    restrict_permissions(&target).await;
    Ok(())
}

async fn local_put_file(dir: &Path, key: &str, src_path: &Path) -> laravel::Result<()> {
    let target = safe_local_path(dir, key)?;
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    if tokio::fs::rename(src_path, &target).await.is_err() {
        tokio::fs::copy(src_path, &target).await?;
        let _ = tokio::fs::remove_file(src_path).await;
    }
    restrict_permissions(&target).await;
    Ok(())
}

async fn restrict_permissions(target: &Path) {
    // A Backup holds the whole database, so keep it readable by the worker only.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tokio::fs::set_permissions(target, std::fs::Permissions::from_mode(0o600)).await;
    }
}

async fn local_get(dir: &Path, key: &str) -> laravel::Result<Vec<u8>> {
    let target = safe_local_path(dir, key)?;
    Ok(tokio::fs::read(target).await?)
}

async fn local_remove(dir: &Path, key: &str) -> laravel::Result<()> {
    let target = safe_local_path(dir, key)?;
    match tokio::fs::remove_file(target).await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn encode_key(key: &str) -> laravel::Result<String> {
    if key.is_empty() || key.starts_with('/') || key.split('/').any(|part| part == "..") {
        return Err(laravel::Error::msg(format!(
            "Kunci penyimpanan Backup tidak valid: {key}"
        )));
    }

    Ok(key.split('/').map(percent_encode).collect::<Vec<_>>().join("/"))
}

/// The subset of RFC 3986 S3 needs for object keys. Everything outside the
/// unreserved set is percent-encoded, including `/` (segments are joined after).
fn percent_encode(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for byte in segment.bytes() {
        let unreserved = matches!(byte, b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~');
        if unreserved {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn amz_date() -> (String, String) {
    // `date` is not a dependency of the application; derive the AWS timestamp
    // from the standard library so the S3 client stays self-contained.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let (year, month, day, hour, minute, second) = civil_from_unix(secs);
    let amz = format!("{year:04}{month:02}{day:02}T{hour:02}{minute:02}{second:02}Z");
    let date_stamp = format!("{year:04}{month:02}{day:02}");
    (amz, date_stamp)
}

/// Converts seconds since the Unix epoch to a UTC civil date and time.
fn civil_from_unix(secs: u64) -> (i32, u32, u32, u32, u32, u32) {
    let days = (secs / 86_400) as i64;
    let seconds_of_day = secs % 86_400;
    let (year, month, day) = civil_from_days(days);
    let hour = (seconds_of_day / 3_600) as u32;
    let minute = ((seconds_of_day % 3_600) / 60) as u32;
    let second = (seconds_of_day % 60) as u32;

    (year, month, day, hour, minute, second)
}

/// Howard Hinnant's days-from-civil inverse, valid for the range the platform
/// will see. No timezone library is needed because S3 always signs in UTC.
fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };

    (year as i32, month as u32, day as u32)
}

struct Signed {
    url: String,
    headers: Vec<(String, String)>,
}

/// Builds one AWS Signature Version 4 request for `method` and `key`. The
/// platform only needs PUT, GET, and DELETE on one bucket, so this avoids a full
/// SDK in the worker.
fn sign(
    config: &Config,
    method: &str,
    key: &str,
    payload_hash: &str,
    extra: &[(&str, &str)],
) -> laravel::Result<Signed> {
    let endpoint = config
        .endpoint
        .as_deref()
        .ok_or_else(|| laravel::Error::msg("S3_ENDPOINT tidak disetel."))?
        .trim_end_matches('/')
        .to_owned();
    let bucket = config
        .bucket
        .as_deref()
        .ok_or_else(|| laravel::Error::msg("S3_BUCKET tidak disetel."))?;
    let access_key_id = config
        .access_key_id
        .as_deref()
        .ok_or_else(|| laravel::Error::msg("S3_ACCESS_KEY_ID tidak disetel."))?;
    let secret_access_key = config
        .secret_access_key
        .as_deref()
        .ok_or_else(|| laravel::Error::msg("S3_SECRET_ACCESS_KEY tidak disetel."))?;

    let encoded_key = encode_key(key)?;
    let url = format!("{endpoint}/{bucket}/{encoded_key}");
    let parsed = url::Url::parse(&url)?;
    let host = parsed
        .host_str()
        .ok_or_else(|| laravel::Error::msg("S3_ENDPOINT tidak punya host."))?
        .to_owned();
    let host = match parsed.port() {
        Some(port) => format!("{host}:{port}"),
        None => host,
    };

    let (amz_date, date_stamp) = amz_date();

    let mut headers = vec![
        ("host".to_owned(), host),
        ("x-amz-content-sha256".to_owned(), payload_hash.to_owned()),
        ("x-amz-date".to_owned(), amz_date.clone()),
    ];
    for (name, value) in extra {
        headers.push((name.to_ascii_lowercase(), (*value).to_owned()));
    }
    headers.sort_by(|left, right| left.0.cmp(&right.0));

    let canonical_headers = headers
        .iter()
        .map(|(name, value)| format!("{name}:{value}\n"))
        .collect::<String>();
    let signed_headers = headers
        .iter()
        .map(|(name, _)| name.as_str())
        .collect::<Vec<_>>()
        .join(";");
    let canonical_request = format!(
        "{method}\n{}\n\n{canonical_headers}{signed_headers}\n{payload_hash}",
        parsed.path()
    );

    let scope = format!("{date_stamp}/{}/s3/aws4_request", config.region);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );
    let signature = hex::encode(hmac(
        &signing_key(secret_access_key, &date_stamp, &config.region),
        string_to_sign.as_bytes(),
    ));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={access_key_id}/{scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );
    headers.push(("authorization".to_owned(), authorization));

    Ok(Signed { url, headers })
}

async fn s3_put(config: &Config, key: &str, body: &[u8]) -> laravel::Result<()> {
    let payload_hash = sha256_hex(body);
    let signed = sign(
        config,
        "PUT",
        key,
        &payload_hash,
        &[("x-amz-server-side-encryption", "AES256")],
    )?;

    let mut request = laravel::http::client::put(&signed.url).timeout(5.minutes());
    for (name, value) in &signed.headers {
        request = request.header(name, value);
    }

    let response = request.body(body.to_vec(), "application/octet-stream").await?;
    if !response.successful() {
        return Err(laravel::Error::msg(format!(
            "S3 PUT {key} gagal dengan status {}.",
            response.status().as_u16()
        )));
    }

    Ok(())
}

async fn s3_put_file(config: &Config, key: &str, src_path: &Path, payload_hash: &str) -> laravel::Result<()> {
    let signed = sign(
        config,
        "PUT",
        key,
        payload_hash,
        &[("x-amz-server-side-encryption", "AES256")],
    )?;

    let mut request = laravel::http::client::put(&signed.url).timeout(30.minutes());
    for (name, value) in &signed.headers {
        request = request.header(name, value);
    }

    let response = request.body_file(src_path, "application/octet-stream").await?;
    if !response.successful() {
        return Err(laravel::Error::msg(format!(
            "S3 PUT {key} gagal dengan status {}.",
            response.status().as_u16()
        )));
    }

    Ok(())
}

async fn s3_download_to_file(config: &Config, key: &str, dest: &Path) -> laravel::Result<()> {
    let signed = sign(config, "GET", key, &sha256_hex(b""), &[])?;
    let mut request = laravel::http::client::get(&signed.url).timeout(30.minutes());
    for (name, value) in &signed.headers {
        request = request.header(name, value);
    }

    let response = request.stream().await?;
    if !response.successful() {
        return Err(laravel::Error::msg(format!(
            "S3 GET {key} gagal dengan status {}.",
            response.status().as_u16()
        )));
    }

    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let mut file = tokio::fs::File::create(dest).await?;
    let mut chunks = response.chunks();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk.map_err(|error| laravel::Error::msg(error.to_string()))?;
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    Ok(())
}

async fn s3_get(config: &Config, key: &str) -> laravel::Result<Vec<u8>> {
    let signed = sign(config, "GET", key, &sha256_hex(b""), &[])?;
    let mut request = laravel::http::client::get(&signed.url).timeout(5.minutes());
    for (name, value) in &signed.headers {
        request = request.header(name, value);
    }

    let response = request.await?;
    if !response.successful() {
        return Err(laravel::Error::msg(format!(
            "S3 GET {key} gagal dengan status {}.",
            response.status().as_u16()
        )));
    }

    Ok(response.bytes().to_vec())
}

async fn s3_remove(config: &Config, key: &str) -> laravel::Result<()> {
    let signed = sign(config, "DELETE", key, &sha256_hex(b""), &[])?;
    let mut request = laravel::http::client::delete(&signed.url).timeout(5.minutes());
    for (name, value) in &signed.headers {
        request = request.header(name, value);
    }

    let response = request.await?;
    if !response.successful() {
        return Err(laravel::Error::msg(format!(
            "S3 DELETE {key} gagal dengan status {}.",
            response.status().as_u16()
        )));
    }

    Ok(())
}
