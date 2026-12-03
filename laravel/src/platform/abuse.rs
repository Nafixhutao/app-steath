use laravel::db;

use crate::http::handlers::abuse::{InvalidReport, RateLimited};

const MAX_URL: usize = 2048;
const MAX_DESCRIPTION: usize = 5000;
const MAX_EMAIL: usize = 254;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidReport(message.into()))
}

fn sha256_hex(value: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(value.as_bytes());
    hex::encode(hasher.finalize())
}

pub async fn create(
    target_url: &str,
    category: &str,
    description: &str,
    reporter_email: Option<&str>,
    challenge_answer: &str,
    ip: &str,
) -> laravel::Result<()> {
    if challenge_answer.trim() != "7" {
        return Err(invalid("Jawaban cek spam salah."));
    }

    let target_url = target_url.trim();
    if target_url.is_empty() || target_url.len() > MAX_URL {
        return Err(invalid("URL yang dilaporkan tidak valid."));
    }
    let parsed = url::Url::parse(target_url).map_err(|_| invalid("URL yang dilaporkan harus URL HTTP atau HTTPS."))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(invalid("URL yang dilaporkan harus URL HTTP atau HTTPS."));
    }

    let categories = ["malware", "phishing", "spam", "copyright", "other"];
    if !categories.contains(&category.trim()) {
        return Err(invalid("Kategori laporan tidak dikenal."));
    }

    let description = description.trim();
    if description.is_empty() || description.chars().count() > MAX_DESCRIPTION {
        return Err(invalid("Deskripsi laporan wajib diisi."));
    }

    let email = match reporter_email.map(str::trim).filter(|value| !value.is_empty()) {
        Some(email) => {
            if email.len() > MAX_EMAIL || !email.contains('@') || !email.contains('.') {
                return Err(invalid("Email pelapor tidak valid."));
            }
            Some(email.to_lowercase())
        }
        None => None,
    };

    let ip_hash = sha256_hex(ip);
    let category = category.trim().to_owned();
    let target_url = parsed.to_string();
    let description = description.to_owned();

    db::transaction(async move |_| {
        // A rolling hour, not a calendar hour. The advisory lock serialises
        // submissions from the same address, and the insert shares the
        // transaction so a failed write never consumes quota.
        let lock = format!("abuse-report:{ip_hash}");
        db::query!(r#"SELECT pg_advisory_xact_lock(hashtext({lock}))"#)
            .statement()
            .await?;

        let recent = db::query!(
            r#"SELECT COALESCE(SUM("count"), 0) AS "total"
               FROM "abuse_report_rate_limit"
               WHERE "ipHash" = {ip_hash} AND "windowStartedAt" > now() - interval '1 hour'"#
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);

        if recent >= 3 {
            return Err(RateLimited.into());
        }

        db::query!(
            r#"INSERT INTO "abuse_report_rate_limit" ("ipHash", "windowStartedAt", "count")
               VALUES ({ip_hash}, date_trunc('minute', now()), 1)
               ON CONFLICT ("ipHash", "windowStartedAt") DO UPDATE
                 SET "count" = "abuse_report_rate_limit"."count" + 1"#
        )
        .statement()
        .await?;

        db::query!(
            r#"INSERT INTO "abuse_report" ("id", "targetUrl", "category", "description", "reporterEmail")
               VALUES (gen_random_uuid()::text, {target_url}, {category}, {description}, {email})"#
        )
        .statement()
        .await?;

        Ok(())
    })
    .await
}

const STATUSES: [&str; 4] = ["new", "triaged", "resolved", "dismissed"];

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidStatus(pub String);

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("Laporan tidak ditemukan.")]
#[status(404)]
pub struct ReportNotFound;

/// Moves one report through the triage states. A platform action has no
/// Organization target, so the audit row uses the platform namespace.
pub async fn set_status(report_id: &str, status: &str, actor_user_id: &str) -> laravel::Result<()> {
    if !STATUSES.contains(&status) {
        return Err(laravel::Error::from(InvalidStatus(format!(
            "Status laporan tidak dikenal: {status}."
        ))));
    }

    let id = report_id;
    #[derive(laravel::db::FromRow)]
    #[allow(dead_code)]
    struct Updated {
        id: String,
    }

    let updated = db::query!(
        r#"UPDATE "abuse_report" SET "status" = {status}, "updatedAt" = now()
           WHERE "id" = {id} RETURNING "id""#
    )
    .insert_returning_as::<Updated>()
    .await?;

    if updated.is_none() {
        return Err(ReportNotFound.into());
    }

    crate::platform::audit::record_platform(
        "platform.abuse_report.updated",
        actor_user_id,
        serde_json::json!({ "reportId": report_id, "status": status }),
    )
    .await
}
