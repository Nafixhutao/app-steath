use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// One durable frame in a session transcript. `seq` is monotonic per session and
/// is assigned by the single writer, so a reconnecting client can ask for
/// everything after the last frame it saw without gaps or duplicates.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub seq: i64,
    pub kind: String,
    pub data: Value,
    pub at: i64,
}

impl AgentEvent {
    pub fn new(seq: i64, kind: impl Into<String>, data: Value) -> Self {
        Self {
            seq,
            kind: kind.into(),
            data,
            at: now_ms(),
        }
    }
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as i64)
        .unwrap_or_default()
}

/// Codex emitted this warning on every turn while a custom provider model had
/// no catalog entry. The runtime now writes one, so both live frames and
/// transcripts recorded before the fix would only repeat a stale notice.
pub fn is_obsolete_notice(event: &AgentEvent) -> bool {
    event.kind == "notice"
        && event
            .data
            .get("message")
            .and_then(Value::as_str)
            .is_some_and(|message| {
                message.starts_with("Model metadata for ")
                    && message.contains("Defaulting to fallback metadata")
            })
}

/// Translate one `codex app-server` JSON-RPC notification into the runtime's
/// vocabulary. Codex names lifecycle methods (`turn/completed`) and item kinds
/// (`agentMessage`, `commandExecution`) in camelCase because the app-server
/// protocol is shared with the TypeScript clients.
pub fn normalize_app_server(notification: &Value) -> Vec<(String, Value)> {
    let method = notification
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let params = notification.get("params").cloned().unwrap_or(Value::Null);
    match method {
        "thread/started" => {
            let thread_id = params
                .get("thread")
                .and_then(|thread| thread.get("id"))
                .cloned()
                .unwrap_or(Value::Null);
            if thread_id.is_null() {
                Vec::new()
            } else {
                vec![("session".to_string(), json!({ "codexThreadId": thread_id }))]
            }
        }
        "turn/started" => vec![("status".to_string(), json!({ "status": "working" }))],
        "turn/completed" => {
            let turn = params.get("turn").cloned().unwrap_or(Value::Null);
            let status = turn
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("failed");
            match status {
                "completed" => vec![("turn".to_string(), json!({ "status": "completed" }))],
                "interrupted" => vec![("turn".to_string(), json!({ "status": "interrupted" }))],
                _ => {
                    let message = turn
                        .get("error")
                        .and_then(|error| error.get("message"))
                        .and_then(Value::as_str)
                        .unwrap_or("The agent turn failed.");
                    vec![
                        ("error".to_string(), json!({ "message": message })),
                        ("turn".to_string(), json!({ "status": "failed" })),
                    ]
                }
            }
        }
        "thread/tokenUsage/updated" => {
            let usage = params
                .get("tokenUsage")
                .and_then(|usage| usage.get("last"))
                .cloned()
                .unwrap_or(Value::Null);
            vec![(
                "usage".to_string(),
                json!({
                    "inputTokens": usage.get("inputTokens").cloned().unwrap_or(json!(0)),
                    "cachedInputTokens": usage.get("cachedInputTokens").cloned().unwrap_or(json!(0)),
                    "outputTokens": usage.get("outputTokens").cloned().unwrap_or(json!(0)),
                    "reasoningOutputTokens": usage.get("reasoningOutputTokens").cloned().unwrap_or(json!(0)),
                }),
            )]
        }
        "item/completed" => match params.get("item") {
            Some(item) => normalize_item(item),
            None => Vec::new(),
        },
        "error" => {
            let message = params
                .get("error")
                .and_then(|error| error.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("The agent reported an error.");
            // A retryable provider error is a warning; Codex retries on its own.
            let kind = if params
                .get("willRetry")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                "notice"
            } else {
                "error"
            };
            vec![(kind.to_string(), json!({ "message": message }))]
        }
        "warning" | "guardianWarning" => notice(
            params
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        ),
        "configWarning" | "deprecationNotice" => notice(
            params
                .get("summary")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        ),
        // Delta frames are transport detail: the runtime keeps the durable
        // `item/completed` frame, which already carries the final text.
        "item/agentMessage/delta"
        | "item/reasoning/textDelta"
        | "item/reasoning/summaryTextDelta"
        | "item/reasoning/summaryPartAdded"
        | "item/commandExecution/outputDelta"
        | "item/fileChange/outputDelta"
        | "thread/status/changed"
        | "thread/readState/changed"
        | "account/rateLimits/updated"
        | "remoteControl/status/changed" => Vec::new(),
        _ => Vec::new(),
    }
}

fn notice(message: &str) -> Vec<(String, Value)> {
    if message.trim().is_empty() {
        Vec::new()
    } else {
        vec![("notice".to_string(), json!({ "message": message }))]
    }
}

fn normalize_item(item: &Value) -> Vec<(String, Value)> {
    let item_type = item.get("type").and_then(Value::as_str).unwrap_or_default();
    let id = item.get("id").cloned().unwrap_or(Value::Null);
    match item_type {
        // The runtime records the prompt itself, so the echoed user item would
        // duplicate it in the transcript.
        "userMessage" => Vec::new(),
        "agentMessage" => vec![(
            "message".to_string(),
            json!({
                "text": item.get("text").and_then(Value::as_str).unwrap_or_default(),
                "itemId": id,
            }),
        )],
        "reasoning" => {
            let text = join_strings(item.get("summary"))
                .or_else(|| join_strings(item.get("content")))
                .unwrap_or_default();
            if text.is_empty() {
                Vec::new()
            } else {
                vec![(
                    "reasoning".to_string(),
                    json!({ "text": text, "itemId": id }),
                )]
            }
        }
        "commandExecution" => vec![(
            "command".to_string(),
            json!({
                "itemId": id,
                "command": item.get("command").cloned().unwrap_or(Value::Null),
                "output": item.get("aggregatedOutput").cloned().unwrap_or(Value::Null),
                "exitCode": item.get("exitCode").cloned().unwrap_or(Value::Null),
                "status": item.get("status").cloned().unwrap_or(Value::Null),
            }),
        )],
        "fileChange" => vec![(
            "file_change".to_string(),
            json!({
                "itemId": id,
                "changes": item.get("changes").cloned().unwrap_or_else(|| json!([])),
                "status": item.get("status").cloned().unwrap_or(Value::Null),
            }),
        )],
        "mcpToolCall" => vec![(
            "tool".to_string(),
            json!({
                "itemId": id,
                "server": item.get("server").cloned().unwrap_or(Value::Null),
                "tool": item.get("tool").cloned().unwrap_or(Value::Null),
                "arguments": item.get("arguments").cloned().unwrap_or(Value::Null),
                "result": item.get("result").cloned().unwrap_or(Value::Null),
                "status": item.get("status").cloned().unwrap_or(Value::Null),
            }),
        )],
        "webSearch" => vec![(
            "tool".to_string(),
            json!({
                "itemId": id,
                "server": "web",
                "tool": "search",
                "result": item.get("query").cloned().unwrap_or(Value::Null),
                "status": "completed",
            }),
        )],
        "plan" => vec![(
            "message".to_string(),
            json!({
                "text": item.get("text").and_then(Value::as_str).unwrap_or_default(),
                "itemId": id,
            }),
        )],
        _ => vec![(
            "system".to_string(),
            json!({ "raw": item, "itemType": item_type }),
        )],
    }
}

fn join_strings(value: Option<&Value>) -> Option<String> {
    let parts: Vec<&str> = value?
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .filter(|part| !part.trim().is_empty())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("\n\n"))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{is_obsolete_notice, normalize_app_server, AgentEvent};

    fn notification(method: &str, params: serde_json::Value) -> serde_json::Value {
        json!({ "method": method, "params": params })
    }

    #[test]
    fn thread_and_turn_notifications_become_runtime_events() {
        let started = normalize_app_server(&notification(
            "thread/started",
            json!({ "thread": { "id": "thread-1" } }),
        ));
        assert_eq!(started[0].0, "session");
        assert_eq!(started[0].1["codexThreadId"], "thread-1");

        let turn = normalize_app_server(&notification(
            "turn/completed",
            json!({ "turn": { "id": "t1", "status": "completed" } }),
        ));
        assert_eq!(turn[0].0, "turn");
        assert_eq!(turn[0].1["status"], "completed");
    }

    #[test]
    fn failed_turns_report_the_provider_error() {
        let events = normalize_app_server(&notification(
            "turn/completed",
            json!({
                "turn": {
                    "id": "t1",
                    "status": "failed",
                    "error": { "message": "model not found" }
                }
            }),
        ));
        assert_eq!(events[0].0, "error");
        assert_eq!(events[0].1["message"], "model not found");
        assert_eq!(events[1].0, "turn");
        assert_eq!(events[1].1["status"], "failed");
    }

    #[test]
    fn completed_items_keep_their_shape() {
        let message = normalize_app_server(&notification(
            "item/completed",
            json!({ "item": { "id": "i1", "type": "agentMessage", "text": "done" } }),
        ));
        assert_eq!(message[0].0, "message");
        assert_eq!(message[0].1["text"], "done");

        let command = normalize_app_server(&notification(
            "item/completed",
            json!({
                "item": {
                    "id": "i2",
                    "type": "commandExecution",
                    "command": "npm test",
                    "aggregatedOutput": "ok",
                    "exitCode": 0,
                    "status": "completed"
                }
            }),
        ));
        assert_eq!(command[0].0, "command");
        assert_eq!(command[0].1["command"], "npm test");
        assert_eq!(command[0].1["exitCode"], 0);
    }

    #[test]
    fn reasoning_summary_is_joined_into_one_note() {
        let events = normalize_app_server(&notification(
            "item/completed",
            json!({
                "item": {
                    "id": "i3",
                    "type": "reasoning",
                    "summary": ["first thought", "second thought"],
                    "content": []
                }
            }),
        ));
        assert_eq!(events[0].0, "reasoning");
        assert_eq!(events[0].1["text"], "first thought\n\nsecond thought");
    }

    #[test]
    fn token_usage_reports_the_last_turn() {
        let events = normalize_app_server(&notification(
            "thread/tokenUsage/updated",
            json!({
                "tokenUsage": {
                    "last": {
                        "inputTokens": 10,
                        "cachedInputTokens": 2,
                        "outputTokens": 4,
                        "reasoningOutputTokens": 1
                    }
                }
            }),
        ));
        assert_eq!(events[0].0, "usage");
        assert_eq!(events[0].1["inputTokens"], 10);
        assert_eq!(events[0].1["cachedInputTokens"], 2);
    }

    #[test]
    fn transport_noise_is_not_persisted() {
        let events = normalize_app_server(&notification(
            "item/agentMessage/delta",
            json!({ "itemId": "i1", "delta": "partial" }),
        ));
        assert!(events.is_empty());

        let status = normalize_app_server(&notification(
            "thread/status/changed",
            json!({ "status": { "type": "idle" } }),
        ));
        assert!(status.is_empty());
    }

    #[test]
    fn warnings_become_notices_and_unknown_items_degrade() {
        let warning = normalize_app_server(&notification(
            "warning",
            json!({ "message": "workspace restored" }),
        ));
        assert_eq!(warning[0].0, "notice");

        let unknown = normalize_app_server(&notification(
            "item/completed",
            json!({ "item": { "id": "i4", "type": "brandNewItem" } }),
        ));
        assert_eq!(unknown[0].0, "system");
        assert_eq!(unknown[0].1["itemType"], "brandNewItem");
    }

    #[test]
    fn stale_model_metadata_notices_are_filtered_on_read() {
        let stale = AgentEvent::new(
            1,
            "notice",
            json!({
                "message": "Model metadata for `custom-model` not found. Defaulting to fallback metadata; this can degrade performance and cause issues."
            }),
        );
        assert!(is_obsolete_notice(&stale));

        let current = AgentEvent::new(2, "notice", json!({ "message": "workspace restored" }));
        assert!(!is_obsolete_notice(&current));

        let error = AgentEvent::new(3, "error", stale.data.clone());
        assert!(!is_obsolete_notice(&error));
    }
}
