use serde_json::{json, Value};
use tokio_postgres::Client;

use crate::crypto;

/// How many messages a reopened conversation restores.
const RESTORE_LIMIT: i64 = 60;
const MAX_CONVERSATIONS: i64 = 50;
const MASKED_VALUE: &str = "********";

const TS: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

#[derive(Debug)]
pub struct OpError {
    pub status: u16,
    pub code: String,
    pub message: String,
}

impl OpError {
    fn new(status: u16, code: &str, message: impl Into<String>) -> Self {
        Self {
            status,
            code: code.to_string(),
            message: message.into(),
        }
    }

    fn not_found(code: &str, message: &str) -> Self {
        Self::new(404, code, message)
    }

    fn bad(code: &str, message: &str) -> Self {
        Self::new(400, code, message)
    }
}

impl From<tokio_postgres::Error> for OpError {
    fn from(error: tokio_postgres::Error) -> Self {
        Self::new(500, "assistant_storage_failed", error.to_string())
    }
}

impl From<crypto::CryptoError> for OpError {
    fn from(error: crypto::CryptoError) -> Self {
        Self::new(error.status(), error.code(), error.message())
    }
}

fn admin_id(body: &Value) -> Result<String, OpError> {
    body.get("adminUserId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .ok_or_else(|| OpError::bad("invalid_body", "adminUserId is required."))
}

fn string_of(body: &Value, key: &str) -> Option<String> {
    body.get(key)
        .and_then(Value::as_str)
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn required(body: &Value, key: &str) -> Result<String, OpError> {
    string_of(body, key).ok_or_else(|| OpError::bad("invalid_body", &format!("{key} is required.")))
}

/* ---------------------------------------------------------- conversations -- */

fn conversation_of(row: &tokio_postgres::Row) -> Value {
    json!({
        "id": row.get::<_, String>("id"),
        "title": row.get::<_, String>("title"),
        "model": row.get::<_, Option<String>>("model"),
        "createdAt": row.get::<_, String>("created_at"),
        "updatedAt": row.get::<_, String>("updated_at"),
    })
}

const CONVERSATION_COLUMNS: &str = r#"
    "id", "title", "model",
    to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
    to_char("updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
"#;

async fn require_conversation(
    db: &Client,
    admin_user_id: &str,
    conversation_id: &str,
) -> Result<Value, OpError> {
    let rows = db
        .query(
            &format!(
                r#"SELECT {CONVERSATION_COLUMNS}
                   FROM "admin_assistant_conversation"
                   WHERE "id" = $1 AND "adminUserId" = $2 AND "archivedAt" IS NULL"#
            ),
            &[&conversation_id, &admin_user_id],
        )
        .await?;
    rows.first()
        .map(conversation_of)
        // 404 rather than 403: another admin must not learn that this id exists.
        .ok_or_else(|| {
            OpError::not_found("conversation_not_found", "Conversation not found.")
        })
}

async fn list_conversations(db: &Client, admin_user_id: &str) -> Result<Value, OpError> {
    let rows = db
        .query(
            &format!(
                r#"SELECT {CONVERSATION_COLUMNS}
                   FROM "admin_assistant_conversation"
                   WHERE "adminUserId" = $1 AND "archivedAt" IS NULL
                   ORDER BY "updatedAt" DESC
                   LIMIT {MAX_CONVERSATIONS}"#
            ),
            &[&admin_user_id],
        )
        .await?;
    Ok(json!({ "conversations": rows.iter().map(conversation_of).collect::<Vec<_>>() }))
}

async fn create_conversation(db: &Client, body: &Value) -> Result<Value, OpError> {
    let admin_user_id = admin_id(body)?;
    let model = string_of(body, "model");
    let rows = db
        .query(
            &format!(
                r#"INSERT INTO "admin_assistant_conversation" ("adminUserId", "model")
                   VALUES ($1, $2)
                   RETURNING {CONVERSATION_COLUMNS}"#
            ),
            &[&admin_user_id, &model],
        )
        .await?;
    Ok(conversation_of(&rows[0]))
}

async fn get_conversation(db: &Client, body: &Value) -> Result<Value, OpError> {
    let admin_user_id = admin_id(body)?;
    let conversation_id = required(body, "conversationId")?;
    let mut conversation =
        require_conversation(db, &admin_user_id, &conversation_id).await?;

    let rows = db
        .query(
            &format!(
                r#"SELECT "id", "role", "parts", "metadata",
                          to_char("createdAt" AT TIME ZONE 'UTC', '{TS}') AS created_at
                   FROM (
                     SELECT "id", "role", "parts", "metadata", "createdAt"
                     FROM "admin_assistant_message"
                     WHERE "conversationId" = $1
                     ORDER BY "createdAt" DESC
                     LIMIT {RESTORE_LIMIT}
                   ) recent
                   ORDER BY "createdAt" ASC"#
            ),
            &[&conversation_id],
        )
        .await?;

    let messages: Vec<Value> = rows
        .iter()
        .map(|row| {
            let created_at: String = row.get("created_at");
            let mut metadata = row.get::<_, Option<Value>>("metadata").unwrap_or_else(|| json!({}));
            if let Value::Object(ref mut entries) = metadata {
                entries.insert("createdAt".to_string(), Value::String(created_at));
            }
            json!({
                "id": row.get::<_, String>("id"),
                "role": row.get::<_, String>("role"),
                "parts": row.get::<_, Value>("parts"),
                "metadata": metadata,
            })
        })
        .collect();

    if let Value::Object(ref mut entries) = conversation {
        entries.insert("messages".to_string(), Value::Array(messages));
    }
    Ok(conversation)
}

async fn archive_conversation(db: &Client, body: &Value) -> Result<Value, OpError> {
    let admin_user_id = admin_id(body)?;
    let conversation_id = required(body, "conversationId")?;
    require_conversation(db, &admin_user_id, &conversation_id).await?;
    db.execute(
        r#"UPDATE "admin_assistant_conversation"
           SET "archivedAt" = now(), "updatedAt" = now()
           WHERE "id" = $1 AND "adminUserId" = $2"#,
        &[&conversation_id, &admin_user_id],
    )
    .await?;
    Ok(json!({ "id": conversation_id, "archived": true }))
}

fn title_from(messages: &[Value]) -> Option<String> {
    for message in messages {
        if message.get("role").and_then(Value::as_str) != Some("user") {
            continue;
        }
        let Some(parts) = message.get("parts").and_then(Value::as_array) else {
            continue;
        };
        let text = parts
            .iter()
            .filter(|part| part.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(" ");
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if !text.is_empty() {
            return Some(if text.chars().count() > 70 {
                format!("{}…", text.chars().take(70).collect::<String>())
            } else {
                text
            });
        }
    }
    None
}

async fn save_messages(db: &Client, body: &Value) -> Result<Value, OpError> {
    let admin_user_id = admin_id(body)?;
    let conversation_id = required(body, "conversationId")?;
    let model = string_of(body, "model").unwrap_or_default();
    require_conversation(db, &admin_user_id, &conversation_id).await?;

    let messages = body
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    // A regenerate replaces the answer that followed this user turn. Without
    // this, every retry appended another assistant message and the reopened
    // conversation showed two replies to the same question.
    if body.get("regenerate").and_then(Value::as_bool).unwrap_or(false) {
        if let Some(user_id) = messages
            .iter()
            .rev()
            .find(|message| message.get("role").and_then(Value::as_str) == Some("user"))
            .and_then(|message| message.get("id").and_then(Value::as_str))
        {
            db.execute(
                r#"DELETE FROM "admin_assistant_message" AS m
                   WHERE m."conversationId" = $1
                     AND m."id" <> $2
                     AND m."createdAt" >= COALESCE(
                       (SELECT u."createdAt" FROM "admin_assistant_message" u
                        WHERE u."id" = $2 AND u."conversationId" = $1),
                       now())"#,
                &[&conversation_id, &user_id],
            )
            .await?;
        }
    }

    for message in &messages {
        let id = required(message, "id")?;
        let role = string_of(message, "role").unwrap_or_default();
        let parts = message.get("parts").cloned().unwrap_or_else(|| json!([]));
        let metadata = message.get("metadata").cloned();

        // Message ids come from the client, so an id that already belongs to
        // another conversation must not be overwritten. The conflict predicate
        // makes that a no-op instead of a cross-conversation write; a zero row
        // count is then reported rather than silently dropping the message.
        let changed = db
            .execute(
                r#"INSERT INTO "admin_assistant_message" ("id", "conversationId", "role", "parts", "metadata")
                   VALUES ($1, $2, $3, $4, $5)
                   ON CONFLICT ("id") DO UPDATE
                   SET "parts" = EXCLUDED."parts", "metadata" = EXCLUDED."metadata"
                   WHERE "admin_assistant_message"."conversationId" = EXCLUDED."conversationId""#,
                &[
                    &id,
                    &conversation_id,
                    &role,
                    &parts,
                    &metadata.as_ref(),
                ],
            )
            .await?;
        if changed == 0 {
            return Err(OpError::new(
                409,
                "message_id_conflict",
                "A message id from another conversation cannot be reused.",
            ));
        }
    }

    let title = title_from(&messages);
    db.execute(
        r#"UPDATE "admin_assistant_conversation"
           SET "updatedAt" = now(),
               "model" = $2,
               "title" = CASE WHEN "title" = 'New conversation' AND $3::text IS NOT NULL
                              THEN $3 ELSE "title" END
           WHERE "id" = $1"#,
        &[&conversation_id, &model, &title],
    )
    .await?;
    Ok(json!({ "saved": messages.len() }))
}

/* ------------------------------------------------------------------ usage -- */

async fn usage(db: &Client, body: &Value) -> Result<Value, OpError> {
    let admin_user_id = admin_id(body)?;
    let row = db
        .query_opt(
            r#"SELECT to_char("day", 'YYYY-MM-DD') AS day,
                      "requests",
                      "promptTokens" AS prompt_tokens,
                      "completionTokens" AS completion_tokens
               FROM "admin_assistant_usage"
               WHERE "adminUserId" = $1 AND "day" = (now() AT TIME ZONE 'utc')::date"#,
            &[&admin_user_id],
        )
        .await?;

    Ok(match row {
        Some(row) => json!({
            "day": row.get::<_, String>("day"),
            "requests": row.get::<_, i32>("requests"),
            "promptTokens": row.get::<_, i64>("prompt_tokens"),
            "completionTokens": row.get::<_, i64>("completion_tokens"),
        }),
        None => {
            let day = db
                .query_one(
                    r#"SELECT to_char((now() AT TIME ZONE 'utc')::date, 'YYYY-MM-DD') AS day"#,
                    &[],
                )
                .await?
                .get::<_, String>("day");
            json!({ "day": day, "requests": 0, "promptTokens": 0, "completionTokens": 0 })
        }
    })
}

/// Claims part of the daily budget before a run starts. The check and the
/// increment are one statement, so two tabs cannot both read "not spent" and
/// then spend the same tokens. The claim is added to `promptTokens` and
/// subtracted again when the run settles, so a crash leaves the budget
/// under-spent rather than over-spent.
async fn reserve_usage(db: &Client, body: &Value) -> Result<Value, OpError> {
    let admin_user_id = admin_id(body)?;
    let tokens = body
        .get("tokens")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(1);
    let budget = body
        .get("budgetTokens")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(0);

    let row = db
        .query_opt(
            r#"WITH used AS (
                   SELECT COALESCE((
                     SELECT ("promptTokens" + "completionTokens")::bigint
                     FROM "admin_assistant_usage"
                     WHERE "adminUserId" = $1
                       AND "day" = (now() AT TIME ZONE 'utc')::date
                   ), 0) AS total
               )
               INSERT INTO "admin_assistant_usage"
                   ("adminUserId", "day", "requests", "promptTokens", "completionTokens")
               SELECT $1, (now() AT TIME ZONE 'utc')::date, 0, $2, 0
               FROM used
               WHERE used.total + $2 <= $3
               ON CONFLICT ("adminUserId", "day") DO UPDATE
               SET "promptTokens" = "admin_assistant_usage"."promptTokens" + EXCLUDED."promptTokens"
               WHERE ("admin_assistant_usage"."promptTokens" + "admin_assistant_usage"."completionTokens")
                     + EXCLUDED."promptTokens" <= $3
               RETURNING ("promptTokens" + "completionTokens")::bigint AS used"#,
            &[&admin_user_id, &tokens, &budget],
        )
        .await?;

    let (reserved, used) = match row {
        Some(row) => (true, row.get::<_, i64>("used")),
        None => {
            let used = db
                .query_opt(
                    r#"SELECT ("promptTokens" + "completionTokens")::bigint AS used
                       FROM "admin_assistant_usage"
                       WHERE "adminUserId" = $1
                         AND "day" = (now() AT TIME ZONE 'utc')::date"#,
                    &[&admin_user_id],
                )
                .await?
                .map(|row| row.get::<_, i64>("used"))
                .unwrap_or(0);
            (false, used)
        }
    };

    Ok(json!({ "reserved": reserved, "used": used, "budget": budget }))
}

async fn record_usage(db: &Client, body: &Value) -> Result<Value, OpError> {
    let admin_user_id = admin_id(body)?;
    let prompt = body.get("promptTokens").and_then(Value::as_i64).unwrap_or(0).max(0);
    let completion = body
        .get("completionTokens")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(0);
    // `reserve_usage` already added its claim to `promptTokens`. Subtract that
    // claim here and add what the provider actually billed, so the stored total
    // stays exact even when the estimate was wrong.
    let reserved = body
        .get("reservedTokens")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(0);
    db.execute(
        r#"INSERT INTO "admin_assistant_usage" ("adminUserId", "day", "requests", "promptTokens", "completionTokens")
           VALUES ($1, (now() AT TIME ZONE 'utc')::date, 1, $2::bigint - $4::bigint, $3)
           ON CONFLICT ("adminUserId", "day") DO UPDATE
           SET "requests" = "admin_assistant_usage"."requests" + 1,
               "promptTokens" = GREATEST("admin_assistant_usage"."promptTokens" + EXCLUDED."promptTokens", 0),
               "completionTokens" = "admin_assistant_usage"."completionTokens" + EXCLUDED."completionTokens""#,
        &[&admin_user_id, &prompt, &completion, &reserved],
    )
    .await?;
    Ok(json!({ "recorded": true }))
}

async fn record_model_speed(db: &Client, body: &Value) -> Result<Value, OpError> {
    let model = required(body, "model")?;
    let tokens = body.get("tokens").and_then(Value::as_i64).unwrap_or(0);
    let decode_ms = body.get("decodeMs").and_then(Value::as_i64).unwrap_or(0);
    if tokens <= 0 || decode_ms <= 0 {
        return Ok(json!({ "recorded": false }));
    }
    db.execute(
        r#"INSERT INTO "admin_assistant_model_speed" ("model", "tokens", "decodeMs", "samples")
           VALUES ($1, $2, $3, 1)
           ON CONFLICT ("model") DO UPDATE
           SET "tokens" = "admin_assistant_model_speed"."tokens" + EXCLUDED."tokens",
               "decodeMs" = "admin_assistant_model_speed"."decodeMs" + EXCLUDED."decodeMs",
               "samples" = "admin_assistant_model_speed"."samples" + 1,
               "updatedAt" = now()"#,
        &[&model, &tokens.max(0), &decode_ms.max(0)],
    )
    .await?;
    Ok(json!({ "recorded": true }))
}

async fn model_speeds(db: &Client) -> Result<Value, OpError> {
    let rows = db
        .query(
            r#"SELECT "model", "tokens", "decodeMs"
               FROM "admin_assistant_model_speed"
               WHERE "decodeMs" > 0"#,
            &[],
        )
        .await?;
    let mut speeds = serde_json::Map::new();
    for row in rows {
        let model: String = row.get("model");
        let tokens: i64 = row.get("tokens");
        let decode_ms: i64 = row.get("decodeMs");
        if decode_ms > 0 {
            speeds.insert(
                model,
                json!(((tokens as f64 / decode_ms as f64) * 1000.0).round() as i64),
            );
        }
    }
    Ok(Value::Object(speeds))
}

/* -------------------------------------------------------------- providers -- */

const PROVIDER_COLUMNS: &str = r#"
    "id", "label", "baseUrl", "apiKeyEncrypted", "defaultModel", "active",
    to_char("updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
"#;

fn provider_summary(row: &tokio_postgres::Row) -> Value {
    let encrypted: Option<String> = row.get("apiKeyEncrypted");
    json!({
        "id": row.get::<_, String>("id"),
        "label": row.get::<_, String>("label"),
        "baseUrl": row.get::<_, String>("baseUrl"),
        "defaultModel": row.get::<_, Option<String>>("defaultModel"),
        "active": row.get::<_, bool>("active"),
        "hasKey": encrypted.is_some(),
        "keyPreview": if encrypted.is_some() { MASKED_VALUE } else { "" },
        "updatedAt": row.get::<_, String>("updated_at"),
    })
}

fn provider_credentials(row: &tokio_postgres::Row, with_key: bool) -> Result<Value, OpError> {
    let encrypted: Option<String> = row.get("apiKeyEncrypted");
    let api_key = match (with_key, encrypted) {
        (false, _) => String::new(),
        (true, Some(sealed)) => crypto::decrypt(&sealed)?,
        (true, None) => String::new(),
    };
    Ok(json!({
        "source": "database",
        "id": row.get::<_, String>("id"),
        "label": row.get::<_, String>("label"),
        "baseUrl": row.get::<_, String>("baseUrl"),
        "apiKey": api_key,
        "defaultModel": row.get::<_, Option<String>>("defaultModel"),
    }))
}

fn provider_label(value: &Value) -> Result<String, OpError> {
    let raw = value.as_str().map(str::trim).unwrap_or_default();
    if raw.is_empty() {
        return Err(OpError::bad("invalid_provider_label", "Enter a provider name."));
    }
    if raw.chars().count() > 80 {
        return Err(OpError::bad(
            "invalid_provider_label",
            "The provider name is too long.",
        ));
    }
    Ok(raw.to_string())
}

fn provider_base_url(value: &Value) -> Result<String, OpError> {
    let raw = value.as_str().map(str::trim).unwrap_or_default();
    if raw.is_empty() {
        return Err(OpError::bad(
            "invalid_provider_url",
            "Enter the provider base URL.",
        ));
    }
    if raw.chars().count() > 2048 {
        return Err(OpError::bad(
            "invalid_provider_url",
            "The provider base URL is too long.",
        ));
    }
    let url = reqwest::Url::parse(raw).map_err(|_| {
        OpError::bad(
            "invalid_provider_url",
            "Enter a full URL such as https://api.example.com/v1.",
        )
    })?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(OpError::bad(
            "invalid_provider_url",
            "The provider URL must use http or https.",
        ));
    }
    if url.host_str().unwrap_or_default().is_empty() {
        return Err(OpError::bad(
            "invalid_provider_url",
            "The provider URL has no host.",
        ));
    }
    Ok(raw.trim_end_matches('/').to_string())
}

fn default_model(value: &Value) -> Result<Option<String>, OpError> {
    if value.is_null() {
        return Ok(None);
    }
    let raw = value.as_str().map(str::trim).unwrap_or_default();
    if raw.is_empty() {
        return Ok(None);
    }
    if raw.chars().count() > 200 {
        return Err(OpError::bad(
            "invalid_default_model",
            "The default model id is too long.",
        ));
    }
    Ok(Some(raw.to_string()))
}

async fn active_count(db: &Client) -> Result<i64, OpError> {
    Ok(db
        .query_one(
            r#"SELECT count(*) AS count FROM "assistant_provider" WHERE "active""#,
            &[],
        )
        .await?
        .get::<_, i64>("count"))
}

async fn activate(db: &Client, id: &str) -> Result<(), OpError> {
    // Clear the old row first: the partial unique index permits one `true` only.
    db.execute(
        r#"UPDATE "assistant_provider" SET "active" = false, "updatedAt" = now()
           WHERE "active" AND "id" <> $1"#,
        &[&id],
    )
    .await?;
    db.execute(
        r#"UPDATE "assistant_provider" SET "active" = true, "updatedAt" = now() WHERE "id" = $1"#,
        &[&id],
    )
    .await?;
    Ok(())
}

async fn list_providers(db: &Client) -> Result<Value, OpError> {
    let rows = db
        .query(
            &format!(
                r#"SELECT {PROVIDER_COLUMNS} FROM "assistant_provider" ORDER BY "active" DESC, "label""#
            ),
            &[],
        )
        .await?;
    Ok(json!({ "providers": rows.iter().map(provider_summary).collect::<Vec<_>>() }))
}

async fn save_provider(db: &Client, body: &Value) -> Result<Value, OpError> {
    let id = string_of(body, "id");
    let typed_key = string_of(body, "apiKey").unwrap_or_default();

    if let Some(id) = id {
        let current = db
            .query_opt(
                &format!(r#"SELECT {PROVIDER_COLUMNS} FROM "assistant_provider" WHERE "id" = $1"#),
                &[&id],
            )
            .await?
            .ok_or_else(|| {
                OpError::not_found("assistant_provider_not_found", "Unknown AI provider.")
            })?;

        let label = match body.get("label") {
            Some(value) => provider_label(value)?,
            None => current.get::<_, String>("label"),
        };
        let base_url = match body.get("baseUrl") {
            Some(value) => provider_base_url(value)?,
            None => current.get::<_, String>("baseUrl"),
        };
        let model = match body.get("defaultModel") {
            Some(value) => default_model(value)?,
            None => current.get::<_, Option<String>>("defaultModel"),
        };
        let encrypted = if typed_key.is_empty() {
            None
        } else {
            Some(crypto::encrypt(&typed_key)?)
        };

        let row = db
            .query_one(
                &format!(
                    r#"UPDATE "assistant_provider"
                       SET "label" = $2, "baseUrl" = $3, "defaultModel" = $4,
                           "apiKeyEncrypted" = COALESCE($5, "apiKeyEncrypted"),
                           "updatedAt" = now()
                       WHERE "id" = $1
                       RETURNING {PROVIDER_COLUMNS}"#
                ),
                &[&id, &label, &base_url, &model, &encrypted],
            )
            .await?;

        if body.get("active").and_then(Value::as_bool) == Some(true) {
            activate(db, &id).await?;
        }

        let mut summary = provider_summary(&row);
        if body.get("active").and_then(Value::as_bool) == Some(true) {
            if let Value::Object(ref mut entries) = summary {
                entries.insert("active".to_string(), Value::Bool(true));
            }
        }
        return Ok(summary);
    }

    let label = provider_label(body.get("label").unwrap_or(&Value::Null))?;
    let base_url = provider_base_url(body.get("baseUrl").unwrap_or(&Value::Null))?;
    let model = match body.get("defaultModel") {
        Some(value) => default_model(value)?,
        None => None,
    };
    let encrypted = if typed_key.is_empty() {
        None
    } else {
        Some(crypto::encrypt(&typed_key)?)
    };

    let row = db
        .query_one(
            &format!(
                r#"INSERT INTO "assistant_provider" ("label", "baseUrl", "apiKeyEncrypted", "defaultModel")
                   VALUES ($1, $2, $3, $4)
                   RETURNING {PROVIDER_COLUMNS}"#
            ),
            &[&label, &base_url, &encrypted, &model],
        )
        .await?;
    let id: String = row.get("id");

    // The first provider becomes active automatically; later ones wait.
    if body.get("active").and_then(Value::as_bool) == Some(true) || active_count(db).await? == 0 {
        activate(db, &id).await?;
        let refreshed = db
            .query_one(
                &format!(r#"SELECT {PROVIDER_COLUMNS} FROM "assistant_provider" WHERE "id" = $1"#),
                &[&id],
            )
            .await?;
        return Ok(provider_summary(&refreshed));
    }
    Ok(provider_summary(&row))
}

async fn delete_provider(db: &Client, body: &Value) -> Result<Value, OpError> {
    let id = required(body, "id")?;
    let deleted = db
        .query_opt(
            r#"DELETE FROM "assistant_provider" WHERE "id" = $1 RETURNING "active""#,
            &[&id],
        )
        .await?
        .ok_or_else(|| OpError::not_found("assistant_provider_not_found", "Unknown AI provider."))?;

    if deleted.get::<_, bool>("active") {
        let next = db
            .query_opt(
                r#"SELECT "id" FROM "assistant_provider" ORDER BY "updatedAt" DESC LIMIT 1"#,
                &[],
            )
            .await?;
        if let Some(next) = next {
            activate(db, &next.get::<_, String>("id")).await?;
        }
    }
    Ok(json!({ "id": id }))
}

async fn import_provider(db: &Client, body: &Value) -> Result<Value, OpError> {
    let existing = db
        .query_one(r#"SELECT count(*) AS count FROM "assistant_provider""#, &[])
        .await?
        .get::<_, i64>("count");
    if existing > 0 {
        return Err(OpError::new(
            409,
            "assistant_provider_exists",
            "A provider already exists. Add another one manually.",
        ));
    }
    save_provider(
        db,
        &json!({
            "label": body.get("label").cloned().unwrap_or(Value::Null),
            "baseUrl": body.get("baseUrl").cloned().unwrap_or(Value::Null),
            "apiKey": body.get("apiKey").cloned().unwrap_or(Value::Null),
            "defaultModel": body.get("defaultModel").cloned().unwrap_or(Value::Null),
            "active": true,
        }),
    )
    .await
}

async fn active_provider(db: &Client, body: &Value) -> Result<Value, OpError> {
    let with_key = body.get("withKey").and_then(Value::as_bool).unwrap_or(false);
    let row = db
        .query_opt(
            &format!(r#"SELECT {PROVIDER_COLUMNS} FROM "assistant_provider" WHERE "active" LIMIT 1"#),
            &[],
        )
        .await?;
    match row {
        Some(row) => provider_credentials(&row, with_key),
        None => Ok(Value::Null),
    }
}

async fn stored_provider(db: &Client, body: &Value) -> Result<Value, OpError> {
    let id = required(body, "id")?;
    let with_key = body.get("withKey").and_then(Value::as_bool).unwrap_or(false);
    let row = db
        .query_opt(
            &format!(r#"SELECT {PROVIDER_COLUMNS} FROM "assistant_provider" WHERE "id" = $1"#),
            &[&id],
        )
        .await?;
    match row {
        Some(row) => provider_credentials(&row, with_key),
        None => Ok(Value::Null),
    }
}

/* --------------------------------------------------------------- dispatch -- */

pub async fn handle(db: &Client, op: &str, body: &Value) -> Result<Value, OpError> {
    match op {
        "list_conversations" => list_conversations(db, &admin_id(body)?).await,
        "create_conversation" => create_conversation(db, body).await,
        "get_conversation" => get_conversation(db, body).await,
        "require_conversation" => {
            let admin_user_id = admin_id(body)?;
            let conversation_id = required(body, "conversationId")?;
            require_conversation(db, &admin_user_id, &conversation_id).await
        }
        "archive_conversation" => archive_conversation(db, body).await,
        "save_messages" => save_messages(db, body).await,
        "usage" => usage(db, body).await,
        "reserve_usage" => reserve_usage(db, body).await,
        "record_usage" => record_usage(db, body).await,
        "record_model_speed" => record_model_speed(db, body).await,
        "model_speeds" => model_speeds(db).await,
        "list_providers" => list_providers(db).await,
        "save_provider" => save_provider(db, body).await,
        "delete_provider" => delete_provider(db, body).await,
        "import_provider" => import_provider(db, body).await,
        "active_provider" => active_provider(db, body).await,
        "stored_provider" => stored_provider(db, body).await,
        other => Err(OpError::bad(
            "unknown_op",
            &format!("Unknown assistant operation: {other}"),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_a_title_from_the_first_user_text() {
        let messages = vec![json!({
            "role": "user",
            "parts": [
                { "type": "file", "url": "x" },
                { "type": "text", "text": "  Kenapa   deploy gagal?  " },
            ],
        })];
        assert_eq!(title_from(&messages).as_deref(), Some("Kenapa deploy gagal?"));
    }

    #[test]
    fn truncates_a_long_title_on_a_character_boundary() {
        let long = "a".repeat(200);
        let messages = vec![json!({
            "role": "user",
            "parts": [{ "type": "text", "text": long }],
        })];
        let title = title_from(&messages).expect("title");
        assert_eq!(title.chars().count(), 71);
        assert!(title.ends_with('…'));
    }

    #[test]
    fn validates_provider_urls() {
        assert_eq!(
            provider_base_url(&json!("https://api.example.com/v1/")).expect("url"),
            "https://api.example.com/v1"
        );
        assert!(provider_base_url(&json!("ftp://example.com")).is_err());
        assert!(provider_base_url(&json!("not a url")).is_err());
    }

    #[test]
    fn bounds_the_provider_label() {
        assert!(provider_label(&json!("  ")).is_err());
        assert!(provider_label(&json!("a".repeat(81))).is_err());
        assert_eq!(provider_label(&json!("  Apaa ")).expect("label"), "Apaa");
    }

    /// Exercises the storage contract against a real PostgreSQL without
    /// touching production: everything runs in one transaction that is rolled
    /// back at the end, including the provider activation it flips.
    #[tokio::test]
    #[ignore = "needs PostgreSQL via DATABASE_URL and ENV_ENCRYPTION_KEY"]
    async fn round_trips_transcripts_and_providers() {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
        let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
            .await
            .expect("connect");
        tokio::spawn(connection);
        client.batch_execute("BEGIN").await.expect("begin");

        let admin = "00000000-0000-0000-0000-00000000beef";

        let created = handle(
            &client,
            "create_conversation",
            &json!({ "adminUserId": admin, "model": "test/model" }),
        )
        .await
        .expect("create conversation");
        let conversation_id = created["id"].as_str().expect("id").to_string();

        handle(
            &client,
            "save_messages",
            &json!({
                "adminUserId": admin,
                "conversationId": conversation_id,
                "model": "test/model",
                "messages": [
                    {
                        "id": "msg-user",
                        "role": "user",
                        "parts": [{ "type": "text", "text": "Kenapa deploy gagal?" }]
                    },
                    {
                        "id": "msg-assistant",
                        "role": "assistant",
                        "parts": [{ "type": "text", "text": "Karena build error." }],
                        "metadata": { "model": "test/model" }
                    }
                ]
            }),
        )
        .await
        .expect("save messages");

        let detail = handle(
            &client,
            "get_conversation",
            &json!({ "adminUserId": admin, "conversationId": conversation_id }),
        )
        .await
        .expect("get conversation");
        assert_eq!(detail["title"], "Kenapa deploy gagal?");
        assert_eq!(detail["messages"].as_array().expect("messages").len(), 2);
        assert_eq!(detail["messages"][0]["metadata"]["createdAt"].as_str().is_some(), true);

        // Regenerating replaces the answer instead of appending a second one.
        handle(
            &client,
            "save_messages",
            &json!({
                "adminUserId": admin,
                "conversationId": conversation_id,
                "model": "test/model",
                "regenerate": true,
                "messages": [
                    {
                        "id": "msg-user",
                        "role": "user",
                        "parts": [{ "type": "text", "text": "Kenapa deploy gagal?" }]
                    },
                    {
                        "id": "msg-assistant-2",
                        "role": "assistant",
                        "parts": [{ "type": "text", "text": "Karena image lama." }],
                        "metadata": { "model": "test/model" }
                    }
                ]
            }),
        )
        .await
        .expect("regenerate messages");

        let regenerated = handle(
            &client,
            "get_conversation",
            &json!({ "adminUserId": admin, "conversationId": conversation_id }),
        )
        .await
        .expect("get regenerated conversation");
        let messages = regenerated["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 2, "regenerate must not keep the old answer");
        assert_eq!(messages[1]["id"], "msg-assistant-2");

        // A message id from another conversation must not be overwritten.
        let other = handle(
            &client,
            "create_conversation",
            &json!({ "adminUserId": admin, "model": "test/model" }),
        )
        .await
        .expect("create second conversation");
        let other_id = other["id"].as_str().expect("id").to_string();
        let conflict = handle(
            &client,
            "save_messages",
            &json!({
                "adminUserId": admin,
                "conversationId": other_id,
                "model": "test/model",
                "messages": [{
                    "id": "msg-user",
                    "role": "user",
                    "parts": [{ "type": "text", "text": "Hijack" }]
                }]
            }),
        )
        .await;
        assert_eq!(conflict.expect_err("must reject").status, 409);
        handle(
            &client,
            "archive_conversation",
            &json!({ "adminUserId": admin, "conversationId": other_id }),
        )
        .await
        .expect("archive second conversation");

        let list = handle(&client, "list_conversations", &json!({ "adminUserId": admin }))
            .await
            .expect("list conversations");
        assert_eq!(list["conversations"].as_array().expect("list").len(), 1);

        handle(
            &client,
            "archive_conversation",
            &json!({ "adminUserId": admin, "conversationId": conversation_id }),
        )
        .await
        .expect("archive");
        let empty = handle(&client, "list_conversations", &json!({ "adminUserId": admin }))
            .await
            .expect("list again");
        assert_eq!(empty["conversations"].as_array().expect("list").len(), 0);

        let provider = handle(
            &client,
            "save_provider",
            &json!({
                "label": "Rollback provider",
                "baseUrl": "https://example.com/v1",
                "apiKey": "sk-test-value",
                "defaultModel": "test/model",
            }),
        )
        .await
        .expect("save provider");
        let provider_id = provider["id"].as_str().expect("provider id").to_string();

        let credentials = handle(
            &client,
            "stored_provider",
            &json!({ "id": provider_id, "withKey": true }),
        )
        .await
        .expect("stored provider");
        assert_eq!(credentials["apiKey"], "sk-test-value");

        handle(&client, "delete_provider", &json!({ "id": provider_id }))
            .await
            .expect("delete provider");

        // The live row was sealed by the Control Plane, not by this process.
        // Reading it proves the two AES-GCM implementations share one format.
        let providers = handle(&client, "list_providers", &json!({ "adminUserId": admin }))
            .await
            .expect("list providers");
        if providers["providers"]
            .as_array()
            .expect("providers")
            .iter()
            .any(|provider| provider["active"] == true && provider["hasKey"] == true)
        {
            let credentials = handle(
                &client,
                "active_provider",
                &json!({ "adminUserId": admin, "withKey": true }),
            )
            .await
            .expect("active provider");
            assert!(
                !credentials["apiKey"].as_str().unwrap_or_default().is_empty(),
                "the Control Plane's sealed key must decrypt here"
            );
        }

        // A reservation is a claim, and the settle must replace it with the
        // real cost instead of adding to it.
        let first = handle(
            &client,
            "reserve_usage",
            &json!({ "adminUserId": admin, "tokens": 400, "budgetTokens": 1_000 }),
        )
        .await
        .expect("reserve");
        assert_eq!(first["reserved"], true);
        assert_eq!(first["used"], 400);

        let over = handle(
            &client,
            "reserve_usage",
            &json!({ "adminUserId": admin, "tokens": 700, "budgetTokens": 1_000 }),
        )
        .await
        .expect("reserve over budget");
        assert_eq!(over["reserved"], false);
        assert_eq!(over["used"], 400);

        handle(
            &client,
            "record_usage",
            &json!({
                "adminUserId": admin,
                "promptTokens": 250,
                "completionTokens": 50,
                "reservedTokens": 400
            }),
        )
        .await
        .expect("record usage");

        let usage = handle(&client, "usage", &json!({ "adminUserId": admin }))
            .await
            .expect("usage");
        assert_eq!(usage["requests"], 1);
        assert_eq!(usage["promptTokens"], 250);
        assert_eq!(usage["completionTokens"], 50);

        let fits = handle(
            &client,
            "reserve_usage",
            &json!({ "adminUserId": admin, "tokens": 700, "budgetTokens": 1_000 }),
        )
        .await
        .expect("reserve after settle");
        assert_eq!(fits["reserved"], true, "300 spent leaves room for 700");

        client.batch_execute("ROLLBACK").await.expect("rollback");
    }
}
