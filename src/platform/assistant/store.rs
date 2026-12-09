use laravel::db;
use laravel::model::create;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;
use serde_json::{Value, json};

use crate::models::{AssistantConversation, AssistantMessage};
use crate::platform::assistant::messages::title_from;

const RESTORE_LIMIT: u64 = 200;
const MAX_CONVERSATIONS: u64 = 50;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub model: Option<String>,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

impl From<AssistantConversation> for ConversationSummary {
    fn from(row: AssistantConversation) -> Self {
        Self {
            id: row.id,
            title: row.title,
            model: row.model,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDetail {
    #[serde(flatten)]
    pub conversation: ConversationSummary,
    pub messages: Vec<StoredMessage>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredMessage {
    pub id: String,
    pub role: String,
    pub parts: Value,
    pub metadata: Value,
}

pub async fn list_conversations(admin_user_id: &str) -> laravel::Result<Vec<ConversationSummary>> {
    let rows = AssistantConversation::query()
        .filter(AssistantConversation::admin_user_id.eq(admin_user_id))
        .filter(AssistantConversation::archived_at.is_null())
        .order_by(AssistantConversation::updated_at.desc())
        .limit(MAX_CONVERSATIONS)
        .get()
        .await?;

    Ok(rows.into_iter().map(ConversationSummary::from).collect())
}

pub async fn create_conversation(admin_user_id: &str, model: Option<&str>) -> laravel::Result<ConversationSummary> {
    let created = create!(AssistantConversation {
        id: str::uuid().to_string(),
        admin_user_id: admin_user_id.to_owned(),
        title: "New conversation".to_owned(),
        model: model.map(str::to_owned),
    })
    .await?;

    Ok(ConversationSummary::from(created))
}

/// Why a conversation cannot be used. A missing row and another admin's row are
/// deliberately the same 404, so an id cannot be probed.
pub async fn require_conversation(
    admin_user_id: &str,
    conversation_id: &str,
) -> laravel::Result<AssistantConversation> {
    AssistantConversation::query()
        .filter(AssistantConversation::admin_user_id.eq(admin_user_id))
        .filter(AssistantConversation::id.eq(conversation_id))
        .filter(AssistantConversation::archived_at.is_null())
        .first()
        .await?
        .or_abort(404)
}

pub async fn get_conversation(admin_user_id: &str, conversation_id: &str) -> laravel::Result<ConversationDetail> {
    let conversation = require_conversation(admin_user_id, conversation_id).await?;

    let rows = AssistantMessage::query()
        .filter(AssistantMessage::conversation_id.eq(conversation_id))
        .order_by(AssistantMessage::created_at.desc())
        .limit(RESTORE_LIMIT)
        .get()
        .await?;

    let mut messages = rows
        .into_iter()
        .map(|row| {
            let mut metadata = row.metadata.unwrap_or_else(|| json!({}));
            if let Value::Object(entries) = &mut metadata {
                entries.insert("createdAt".to_owned(), json!(row.created_at));
            }
            StoredMessage {
                id: row.id,
                role: row.role,
                parts: row.parts,
                metadata,
            }
        })
        .collect::<Vec<_>>();
    messages.reverse();

    Ok(ConversationDetail {
        conversation: ConversationSummary::from(conversation),
        messages,
    })
}

pub async fn archive_conversation(admin_user_id: &str, conversation_id: &str) -> laravel::Result<()> {
    require_conversation(admin_user_id, conversation_id).await?;

    db::query!(
        r#"UPDATE "admin_assistant_conversation"
           SET "archivedAt" = now(), "updatedAt" = now()
           WHERE "id" = {conversation_id} AND "adminUserId" = {admin_user_id}"#
    )
    .update()
    .await?;

    Ok(())
}

/// Upserts the client's transcript. Ids come from the browser, so an id that
/// already belongs to another conversation must never be overwritten: the
/// conflict predicate makes that a no-op and a zero row count becomes a 409.
pub async fn save_messages(
    admin_user_id: &str,
    conversation_id: &str,
    model: Option<&str>,
    messages: &[Value],
    regenerate: bool,
) -> laravel::Result<()> {
    require_conversation(admin_user_id, conversation_id).await?;

    if regenerate
        && let Some(user_id) = messages
            .iter()
            .rev()
            .find(|message| message.get("role").and_then(Value::as_str) == Some("user"))
            .and_then(|message| message.get("id").and_then(Value::as_str))
    {
        db::query!(
            r#"DELETE FROM "admin_assistant_message" AS m
               WHERE m."conversationId" = {conversation_id}
                 AND m."id" <> {user_id}
                 AND m."createdAt" >= COALESCE(
                   (SELECT u."createdAt" FROM "admin_assistant_message" u
                    WHERE u."id" = {user_id} AND u."conversationId" = {conversation_id}),
                   now())"#
        )
        .delete()
        .await?;
    }

    for message in messages {
        let Some(id) = message.get("id").and_then(Value::as_str) else {
            return Err(laravel::abort_with(
                StatusCode::UNPROCESSABLE_ENTITY,
                "A message without an id cannot be saved.",
            ));
        };
        let role = message.get("role").and_then(Value::as_str).unwrap_or_default();
        let parts = message.get("parts").cloned().unwrap_or_else(|| json!([]));
        let metadata = message.get("metadata").cloned();

        let changed = db::query!(
            r#"INSERT INTO "admin_assistant_message" ("id", "conversationId", "role", "parts", "metadata")
               VALUES ({id}, {conversation_id}, {role}, {parts}::jsonb, {metadata}::jsonb)
               ON CONFLICT ("id") DO UPDATE
               SET "parts" = EXCLUDED."parts", "metadata" = EXCLUDED."metadata"
               WHERE "admin_assistant_message"."conversationId" = EXCLUDED."conversationId""#
        )
        .insert()
        .await?;

        if changed.rows_affected() == 0 {
            return Err(laravel::abort_with(
                StatusCode::CONFLICT,
                "A message id from another conversation cannot be reused.",
            ));
        }
    }

    let title = title_from(messages);
    let model = model.filter(|value| !value.trim().is_empty());
    db::query!(
        r#"UPDATE "admin_assistant_conversation"
           SET "updatedAt" = now(),
               "model" = COALESCE({model}, "model"),
               "title" = CASE WHEN "title" = 'New conversation' AND {title}::text IS NOT NULL
                              THEN {title} ELSE "title" END
           WHERE "id" = {conversation_id}"#
    )
    .update()
    .await?;

    Ok(())
}

pub async fn save_assistant_message(conversation_id: &str, parts: &Value, metadata: &Value) -> laravel::Result<String> {
    let id = str::uuid().to_string();
    create!(AssistantMessage {
        id: id.clone(),
        conversation_id: conversation_id.to_owned(),
        role: "assistant".to_owned(),
        parts: parts.clone(),
        metadata: Some(metadata.clone()),
    })
    .await?;
    db::query!(
        r#"UPDATE "admin_assistant_conversation"
           SET "updatedAt" = now() WHERE "id" = {conversation_id}"#
    )
    .update()
    .await?;
    Ok(id)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub day: String,
    pub requests: i32,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub budget_tokens: i64,
}

pub async fn usage(admin_user_id: &str, budget: i64) -> laravel::Result<Usage> {
    #[derive(laravel::db::FromRow)]
    struct UsageRow {
        day: String,
        requests: i32,
        prompt_tokens: i64,
        completion_tokens: i64,
    }

    let row = db::query!(
        r#"SELECT to_char("day", 'YYYY-MM-DD') AS day,
                  "requests",
                  "promptTokens" AS "prompt_tokens",
                  "completionTokens" AS "completion_tokens"
           FROM "admin_assistant_usage"
           WHERE "adminUserId" = {admin_user_id} AND "day" = (now() AT TIME ZONE 'utc')::date"#
    )
    .select_as::<UsageRow>()
    .await?
    .into_iter()
    .next();

    if let Some(row) = row {
        return Ok(Usage {
            day: row.day,
            requests: row.requests,
            prompt_tokens: row.prompt_tokens,
            completion_tokens: row.completion_tokens,
            budget_tokens: budget,
        });
    }

    let day = db::query!(r#"SELECT to_char((now() AT TIME ZONE 'utc')::date, 'YYYY-MM-DD') AS day"#)
        .select_as::<String>()
        .await?
        .first()
        .cloned()
        .unwrap_or_default();

    Ok(Usage {
        day,
        requests: 0,
        prompt_tokens: 0,
        completion_tokens: 0,
        budget_tokens: budget,
    })
}

/// Claims part of the daily budget before a run starts. The check and the
/// increment are one statement, so two tabs cannot both read "not spent" and
/// then spend the same tokens. A crash leaves the budget under-spent, never
/// over-spent.
pub async fn reserve_usage(admin_user_id: &str, tokens: i64, budget: i64) -> laravel::Result<bool> {
    let tokens = tokens.max(1);
    let used = db::query!(
        r#"WITH used AS (
               SELECT COALESCE((
                 SELECT ("promptTokens" + "completionTokens")::bigint
                 FROM "admin_assistant_usage"
                 WHERE "adminUserId" = {admin_user_id}
                   AND "day" = (now() AT TIME ZONE 'utc')::date
               ), 0) AS total
           )
           INSERT INTO "admin_assistant_usage"
               ("adminUserId", "day", "requests", "promptTokens", "completionTokens")
           SELECT {admin_user_id}, (now() AT TIME ZONE 'utc')::date, 0, {tokens}, 0
           FROM used
           WHERE used.total + {tokens} <= {budget}
           ON CONFLICT ("adminUserId", "day") DO UPDATE
           SET "promptTokens" = "admin_assistant_usage"."promptTokens" + EXCLUDED."promptTokens"
           WHERE ("admin_assistant_usage"."promptTokens" + "admin_assistant_usage"."completionTokens")
                 + EXCLUDED."promptTokens" <= {budget}
           RETURNING ("promptTokens" + "completionTokens")::bigint"#
    )
    .select_as::<i64>()
    .await?;

    Ok(!used.is_empty())
}

pub async fn record_usage(
    admin_user_id: &str,
    prompt_tokens: i64,
    completion_tokens: i64,
    reserved_tokens: i64,
) -> laravel::Result<()> {
    db::query!(
        r#"INSERT INTO "admin_assistant_usage" ("adminUserId", "day", "requests", "promptTokens", "completionTokens")
           VALUES ({admin_user_id}, (now() AT TIME ZONE 'utc')::date, 1, {prompt_tokens}::bigint - {reserved_tokens}::bigint, {completion_tokens})
           ON CONFLICT ("adminUserId", "day") DO UPDATE
           SET "requests" = "admin_assistant_usage"."requests" + 1,
               "promptTokens" = GREATEST("admin_assistant_usage"."promptTokens" + EXCLUDED."promptTokens", 0),
               "completionTokens" = "admin_assistant_usage"."completionTokens" + EXCLUDED."completionTokens""#
    )
    .insert()
    .await?;
    Ok(())
}

pub async fn record_model_speed(model: &str, tokens: i64, decode_ms: i64) -> laravel::Result<()> {
    if tokens <= 0 || decode_ms <= 0 {
        return Ok(());
    }
    db::query!(
        r#"INSERT INTO "admin_assistant_model_speed" ("model", "tokens", "decodeMs", "samples")
           VALUES ({model}, {tokens}, {decode_ms}, 1)
           ON CONFLICT ("model") DO UPDATE
           SET "tokens" = "admin_assistant_model_speed"."tokens" + EXCLUDED."tokens",
               "decodeMs" = "admin_assistant_model_speed"."decodeMs" + EXCLUDED."decodeMs",
               "samples" = "admin_assistant_model_speed"."samples" + 1,
               "updatedAt" = now()"#
    )
    .insert()
    .await?;
    Ok(())
}

pub async fn model_speeds() -> laravel::Result<std::collections::BTreeMap<String, i64>> {
    #[derive(laravel::db::FromRow)]
    struct SpeedRow {
        model: String,
        tokens: i64,
        decode_ms: i64,
    }

    let rows = db::query!(
        r#"SELECT "model", "tokens", "decodeMs" AS "decode_ms"
           FROM "admin_assistant_model_speed"
           WHERE "decodeMs" > 0"#
    )
    .select_as::<SpeedRow>()
    .await?;

    let mut speeds = std::collections::BTreeMap::new();
    for row in rows {
        if row.decode_ms > 0 {
            speeds.insert(
                row.model,
                ((row.tokens as f64 / row.decode_ms as f64) * 1000.0).round() as i64,
            );
        }
    }
    Ok(speeds)
}
