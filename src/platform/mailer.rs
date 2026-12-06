use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use laravel::db;
use laravel::time::{Timestamp, ToSpan};
use serde::Serialize;

use crate::platform::secrets;

const MAX_ATTEMPTS: i32 = 5;
const BATCH: i64 = 10;

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(400)]
pub struct InvalidEmail(pub String);

#[derive(Clone, Debug)]
pub struct MailInput {
    pub to: String,
    pub subject: String,
    pub html: String,
    pub text: String,
}

/// Stores a message before any provider is contacted. The row id is the
/// idempotency key sent to the provider, so a retry cannot deliver twice.
pub async fn enqueue(input: &MailInput) -> laravel::Result<String> {
    let to = input.to.trim().to_lowercase();
    if to.is_empty() || to.len() > 254 || !to.contains('@') || !to.contains('.') {
        return Err(InvalidEmail("Alamat email penerima tidak valid.".into()).into());
    }
    let subject = input.subject.trim();
    if subject.is_empty() || input.html.trim().is_empty() {
        return Err(InvalidEmail("Subjek dan isi email wajib diisi.".into()).into());
    }

    let id = laravel::str::uuid().to_string();
    let html = input.html.clone();
    let text = input.text.clone();
    let subject = subject.to_owned();

    db::query!(
        r#"INSERT INTO "email_outbox" ("id", "toEmail", "subject", "html", "text")
           VALUES ({id}, {to}, {subject}, {html}, {text})"#
    )
    .statement()
    .await?;

    Ok(id)
}

/// Convenience HTML for the invitation email. Kept here so the mail layout and
/// the outbox contract stay in one place.
pub async fn enqueue_invitation(
    to: &str,
    organization_name: &str,
    inviter_name: &str,
    invitation_id: &str,
) -> laravel::Result<String> {
    let base = std::env::var("APP_URL").unwrap_or_else(|_| "http://localhost".to_owned());
    let link = format!("{}/invite/{invitation_id}", base.trim_end_matches('/'));
    let escaped_org = html_escape(organization_name);
    let escaped_inviter = html_escape(inviter_name);

    enqueue(&MailInput {
        to: to.to_owned(),
        subject: format!("Undangan bergabung dengan {organization_name} di Stealth"),
        html: format!(
            "<p>{escaped_inviter} mengundang Anda bergabung dengan <strong>{escaped_org}</strong> di Stealth.</p>\
             <p><a href=\"{link}\">Terima undangan</a></p>\
             <p>Tautan ini berlaku selama 7 hari.</p>"
        ),
        text: format!(
            "{inviter_name} mengundang Anda bergabung dengan {organization_name} di Stealth.\n\
             Buka tautan ini untuk menerima: {link}\nTautan berlaku 7 hari."
        ),
    })
    .await
}

/// True when the Admin Console has at least one enabled email provider in `email_provider`.
pub async fn has_enabled_provider() -> laravel::Result<bool> {
    let exists = db::query!(r#"SELECT EXISTS(SELECT 1 FROM "email_provider" WHERE "enabled" = true) AS "enabled""#)
        .scalar::<bool>()
        .await?;
    Ok(exists.unwrap_or(false))
}

/// Enqueues a password reset link through the platform `email_outbox` so Admin Console
/// mail providers deliver password resets alongside invitations.
pub async fn enqueue_password_reset(to: &str, reset_url: &str) -> laravel::Result<String> {
    let escaped_url = html_escape(reset_url);

    enqueue(&MailInput {
        to: to.to_owned(),
        subject: "Reset password akun Stealth".to_owned(),
        html: format!(
            "<p>Kami menerima permintaan untuk mengatur ulang password akun Stealth Anda.</p>\
             <p><a href=\"{escaped_url}\">Atur ulang password</a></p>\
             <p>Tautan ini berlaku selama 60 menit. Abaikan email ini jika Anda tidak memintanya.</p>"
        ),
        text: format!(
            "Kami menerima permintaan untuk mengatur ulang password akun Stealth Anda.\n\
             Buka tautan berikut untuk melanjutkan: {reset_url}\n\
             Tautan berlaku selama 60 menit."
        ),
    })
    .await
}

fn html_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[derive(Clone, Debug, laravel::db::FromRow)]
#[allow(dead_code)]
struct OutboxRow {
    id: String,
    #[db(rename = "toEmail")]
    to_email: String,
    subject: String,
    html: String,
    text: String,
    status: String,
    provider: Option<String>,
    #[db(rename = "providerMessageId")]
    provider_message_id: Option<String>,
    attempts: i32,
    #[db(rename = "lastError")]
    last_error: Option<String>,
}

#[derive(Clone, Debug, laravel::db::FromRow)]
#[allow(dead_code)]
struct ProviderRow {
    provider: String,
    #[db(rename = "apiKeyEncrypted")]
    api_key_encrypted: Option<String>,
    #[db(rename = "apiSecretEncrypted")]
    api_secret_encrypted: Option<String>,
    #[db(rename = "fromEmail")]
    from_email: String,
    #[db(rename = "fromName")]
    from_name: String,
}

enum DeliveryError {
    /// A 429: return the provider's local quota so the next provider can try.
    Quota(String),
    /// Any other refusal. The message has already been redacted.
    Refused(String),
}

/// A recent delivery, for the Admin Console's outbox monitor.
#[derive(Clone, Debug, Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct OutboxSummary {
    pub id: String,
    #[db(rename = "toEmail")]
    pub to_email: String,
    pub subject: String,
    pub status: String,
    pub provider: Option<String>,
    pub attempts: i32,
    #[db(rename = "lastError")]
    pub last_error: Option<String>,
    #[db(rename = "createdAt")]
    pub created_at: Timestamp,
    #[db(rename = "sentAt")]
    pub sent_at: Option<Timestamp>,
}

pub async fn list_outbox(limit: i64) -> laravel::Result<Vec<OutboxSummary>> {
    let limit = limit.clamp(1, 100);

    db::query!(
        r#"SELECT "id", "toEmail", "subject", "status", "provider", "attempts",
                  "lastError", "createdAt", "sentAt"
           FROM "email_outbox" ORDER BY "createdAt" DESC LIMIT {limit}"#
    )
    .select_as::<OutboxSummary>()
    .await
}

/// Requeues a failed message; the worker delivers it on its next pass. A
/// message already sent is left alone, so this is safe to repeat.
pub async fn retry(id: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "email_outbox"
           SET "status" = 'queued', "attempts" = 0, "nextAttemptAt" = now(),
               "lastError" = NULL
           WHERE "id" = {id} AND "status" <> 'sent'"#
    )
    .update()
    .await?;

    Ok(())
}

/// Claims up to ten due messages and delivers each one. Safe to call on a short
/// interval: the claim uses SKIP LOCKED, and a crashed `sending` row is
/// reclaimed after five minutes.
pub async fn process_batch() -> laravel::Result<(usize, usize, usize)> {
    #[derive(Debug, laravel::db::FromRow)]
    struct Claimed {
        id: String,
    }

    let batch = BATCH;
    let claimed = db::query!(
        r#"UPDATE "email_outbox"
           SET "status" = 'sending', "attempts" = "attempts" + 1
           WHERE "id" IN (
             SELECT "id" FROM "email_outbox"
             WHERE ("status" = 'queued'
                    OR ("status" = 'sending' AND "updatedAt" < now() - interval '5 minutes'))
               AND "nextAttemptAt" <= now()
             ORDER BY "createdAt" ASC LIMIT {batch}
             FOR UPDATE SKIP LOCKED
           )
           RETURNING "id""#
    )
    .select_as::<Claimed>()
    .await?;

    let mut sent = 0;
    let mut retried = 0;
    let mut failed = 0;

    for claim in claimed {
        let Some(row) = load(&claim.id).await? else {
            continue;
        };

        match deliver_with_fallback(&row).await {
            Ok((provider, message_id)) => {
                mark_sent(&row.id, &provider, &message_id).await?;
                record_provider_sent(&provider).await?;
                sent += 1;
            }
            Err(message) => {
                if mark_failure(&row, &message).await? {
                    failed += 1;
                } else {
                    retried += 1;
                }
            }
        }
    }

    Ok((sent, retried, failed))
}

async fn load(id: &str) -> laravel::Result<Option<OutboxRow>> {
    db::query!(
        r#"SELECT "id", "toEmail", "subject", "html", "text", "status", "provider",
                  "providerMessageId", "attempts", "lastError"
           FROM "email_outbox" WHERE "id" = {id}"#
    )
    .select_one_as::<OutboxRow>()
    .await
}

async fn deliver_with_fallback(row: &OutboxRow) -> Result<(String, String), String> {
    let mut attempted: Vec<String> = Vec::new();

    for _ in 0..2 {
        let provider = match pick_provider(&attempted).await {
            Ok(Some(provider)) => provider,
            Ok(None) => {
                return Err("Tidak ada provider email yang punya kuota. Atur di Admin Settings.".into());
            }
            Err(error) => return Err(error.to_string()),
        };
        attempted.push(provider.clone());

        match deliver(row, &provider).await {
            Ok(message_id) => {
                let _ = clear_provider_error(&provider).await;
                return Ok((provider, message_id));
            }
            Err(DeliveryError::Quota(message)) => {
                let _ = exhaust_provider(&provider, &message).await;
                continue;
            }
            Err(DeliveryError::Refused(message)) => {
                let _ = record_provider_error(&provider, &message).await;
                return Err(message);
            }
        }
    }

    Err("Tidak ada provider email yang punya kuota. Atur di Admin Settings.".into())
}

async fn pick_provider(excluded: &[String]) -> laravel::Result<Option<String>> {
    refresh_provider_counters().await?;

    #[derive(laravel::db::FromRow)]
    struct Row {
        provider: String,
    }

    let excluded = excluded.to_vec();
    let rows = db::query!(
        r#"SELECT "provider" FROM "email_provider"
           WHERE "enabled" = true AND "usedMonth" < "monthlyLimit" AND "usedDay" < "dailyLimit"
           ORDER BY "priority", "provider""#
    )
    .select_as::<Row>()
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| row.provider)
        .find(|provider| !excluded.contains(provider)))
}

async fn load_provider(provider: &str) -> laravel::Result<Option<ProviderRow>> {
    db::query!(
        r#"SELECT "provider", "apiKeyEncrypted", "apiSecretEncrypted", "fromEmail", "fromName"
           FROM "email_provider" WHERE "provider" = {provider}"#
    )
    .select_one_as::<ProviderRow>()
    .await
}

async fn deliver(row: &OutboxRow, provider: &str) -> Result<String, DeliveryError> {
    let credentials = load_provider(provider)
        .await
        .map_err(|error| DeliveryError::Refused(error.to_string()))?
        .ok_or_else(|| DeliveryError::Refused("Provider email tidak ditemukan.".into()))?;

    let api_key = credentials
        .api_key_encrypted
        .as_deref()
        .ok_or_else(|| DeliveryError::Refused("Provider email belum punya API key.".into()))
        .and_then(|sealed| secrets::decrypt(sealed).map_err(|error| DeliveryError::Refused(error.to_string())))?;
    if credentials.from_email.trim().is_empty() {
        return Err(DeliveryError::Refused("Alamat pengirim email belum diisi.".into()));
    }

    match provider {
        "resend" => deliver_resend(row, &credentials, &api_key).await,
        "mailjet" => {
            let secret = credentials
                .api_secret_encrypted
                .as_deref()
                .ok_or_else(|| DeliveryError::Refused("Mailjet belum punya API secret.".into()))
                .and_then(|sealed| {
                    secrets::decrypt(sealed).map_err(|error| DeliveryError::Refused(error.to_string()))
                })?;
            deliver_mailjet(row, &credentials, &api_key, &secret).await
        }
        other => Err(DeliveryError::Refused(format!(
            "Provider email tidak dikenal: {other}."
        ))),
    }
}

fn from_header(provider: &ProviderRow) -> String {
    if provider.from_name.trim().is_empty() {
        provider.from_email.clone()
    } else {
        format!("{} <{}>", provider.from_name, provider.from_email)
    }
}

async fn deliver_resend(row: &OutboxRow, provider: &ProviderRow, api_key: &str) -> Result<String, DeliveryError> {
    let response = laravel::http::client::post("https://api.resend.com/emails")
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Idempotency-Key", &row.id)
        .timeout(15.seconds())
        .json(serde_json::json!({
            "from": from_header(provider),
            "to": [row.to_email],
            "subject": row.subject,
            "html": row.html,
            "text": row.text,
        }))
        .await
        .map_err(|error| DeliveryError::Refused(sanitize(&error.to_string(), api_key)))?;

    let status = response.status().as_u16();
    let body = String::from_utf8_lossy(response.bytes()).into_owned();
    if status == 429 {
        return Err(DeliveryError::Quota("Kuota provider tercapai.".into()));
    }
    if !response.successful() {
        return Err(DeliveryError::Refused(sanitize(
            &if body.is_empty() {
                format!("HTTP {status}")
            } else {
                body
            },
            api_key,
        )));
    }

    let parsed: serde_json::Value =
        serde_json::from_str(&body).map_err(|_| DeliveryError::Refused("Resend tidak mengembalikan JSON.".into()))?;
    parsed["id"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| DeliveryError::Refused("Resend tidak mengembalikan message id.".into()))
}

async fn deliver_mailjet(
    row: &OutboxRow,
    provider: &ProviderRow,
    api_key: &str,
    api_secret: &str,
) -> Result<String, DeliveryError> {
    let basic = BASE64.encode(format!("{api_key}:{api_secret}"));
    let response = laravel::http::client::post("https://api.mailjet.com/v3.1/send")
        .header("Authorization", format!("Basic {basic}"))
        .timeout(15.seconds())
        .json(serde_json::json!({
            "Messages": [{
                "From": { "Email": provider.from_email, "Name": if provider.from_name.is_empty() { "Stealth" } else { provider.from_name.as_str() } },
                "To": [{ "Email": row.to_email }],
                "Subject": row.subject,
                "HTMLPart": row.html,
                "TextPart": row.text,
                "CustomID": row.id,
            }]
        }))
        .await
        .map_err(|error| DeliveryError::Refused(sanitize(&error.to_string(), api_key)))?;

    let status = response.status().as_u16();
    let body = String::from_utf8_lossy(response.bytes()).into_owned();
    if status == 429 {
        return Err(DeliveryError::Quota("Kuota provider tercapai.".into()));
    }
    if !response.successful() {
        return Err(DeliveryError::Refused(sanitize(
            &if body.is_empty() {
                format!("HTTP {status}")
            } else {
                body
            },
            api_key,
        )));
    }

    let parsed: serde_json::Value =
        serde_json::from_str(&body).map_err(|_| DeliveryError::Refused("Mailjet tidak mengembalikan JSON.".into()))?;
    let message = &parsed["Messages"][0];
    let id = message["To"][0]["MessageUUID"].as_str();
    if message["Status"].as_str() != Some("success") {
        return Err(DeliveryError::Refused("Mailjet menolak pesan.".into()));
    }

    id.map(str::to_owned)
        .ok_or_else(|| DeliveryError::Refused("Mailjet tidak mengembalikan message id.".into()))
}

fn sanitize(value: &str, secret: &str) -> String {
    let redacted = if secret.len() >= 4 {
        value.replace(secret, "***")
    } else {
        value.to_owned()
    };
    redacted.chars().take(400).collect()
}

async fn mark_sent(id: &str, provider: &str, message_id: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "email_outbox"
           SET "status" = 'sent', "provider" = {provider}, "providerMessageId" = {message_id},
               "sentAt" = now(), "lastError" = NULL
           WHERE "id" = {id}"#
    )
    .update()
    .await?;

    Ok(())
}

/// Returns true when the message has exhausted its retry budget.
async fn mark_failure(row: &OutboxRow, message: &str) -> laravel::Result<bool> {
    let exhausted = row.attempts >= MAX_ATTEMPTS;
    let minutes = if exhausted {
        0
    } else {
        std::cmp::min(60, 2_i32.pow(row.attempts.clamp(1, 6) as u32))
    };
    let id = row.id.clone();
    let status = if exhausted { "failed" } else { "queued" };
    let message = message.chars().take(400).collect::<String>();

    db::query!(
        r#"UPDATE "email_outbox"
           SET "status" = {status}, "lastError" = {message},
               "nextAttemptAt" = now() + make_interval(mins => {minutes})
           WHERE "id" = {id}"#
    )
    .update()
    .await?;

    Ok(exhausted)
}

async fn record_provider_sent(provider: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "email_provider"
           SET "usedMonth" = CASE WHEN "quotaMonth" = to_char(now(), 'YYYY-MM')
                                  THEN "usedMonth" + 1 ELSE 1 END,
               "usedDay" = CASE WHEN "quotaDay" = to_char(now(), 'YYYY-MM-DD')
                                THEN "usedDay" + 1 ELSE 1 END,
               "quotaMonth" = to_char(now(), 'YYYY-MM'),
               "quotaDay" = to_char(now(), 'YYYY-MM-DD'),
               "lastError" = NULL
           WHERE "provider" = {provider}"#
    )
    .update()
    .await?;

    Ok(())
}

async fn refresh_provider_counters() -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "email_provider"
           SET "usedDay" = CASE WHEN "quotaDay" = to_char(now(), 'YYYY-MM-DD')
                                THEN "usedDay" ELSE 0 END,
               "usedMonth" = CASE WHEN "quotaMonth" = to_char(now(), 'YYYY-MM')
                                  THEN "usedMonth" ELSE 0 END,
               "quotaDay" = to_char(now(), 'YYYY-MM-DD'),
               "quotaMonth" = to_char(now(), 'YYYY-MM')"#
    )
    .update()
    .await?;

    Ok(())
}

async fn exhaust_provider(provider: &str, message: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "email_provider"
           SET "usedMonth" = "monthlyLimit", "lastError" = {message}
           WHERE "provider" = {provider}"#
    )
    .update()
    .await?;
    Ok(())
}

async fn record_provider_error(provider: &str, message: &str) -> laravel::Result<()> {
    let message = message.chars().take(500).collect::<String>();
    db::query!(r#"UPDATE "email_provider" SET "lastError" = {message} WHERE "provider" = {provider}"#)
        .update()
        .await?;
    Ok(())
}

async fn clear_provider_error(provider: &str) -> laravel::Result<()> {
    db::query!(r#"UPDATE "email_provider" SET "lastError" = NULL WHERE "provider" = {provider}"#)
        .update()
        .await?;
    Ok(())
}
