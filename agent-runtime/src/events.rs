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

/// Translate one Codex JSONL record into the runtime's vocabulary.
///
/// Codex mixes lifecycle records (`turn.started`) with item records
/// (`item.completed`). Keeping the raw item inside `data` for unknown types means
/// a future Codex release degrades to a readable event instead of a parse error.
pub fn normalize_codex(record: &Value) -> Vec<(String, Value)> {
    let record_type = record
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    match record_type {
        "thread.started" => vec![(
            "session".to_string(),
            json!({
                "codexThreadId": record.get("thread_id").cloned().unwrap_or(Value::Null),
            }),
        )],
        "turn.started" => vec![("status".to_string(), json!({ "status": "working" }))],
        "turn.completed" => {
            let usage = record.get("usage").cloned().unwrap_or_else(|| json!({}));
            vec![
                (
                    "usage".to_string(),
                    json!({
                        "inputTokens": usage.get("input_tokens").cloned().unwrap_or(json!(0)),
                        "cachedInputTokens": usage.get("cached_input_tokens").cloned().unwrap_or(json!(0)),
                        "outputTokens": usage.get("output_tokens").cloned().unwrap_or(json!(0)),
                        "reasoningOutputTokens": usage.get("reasoning_output_tokens").cloned().unwrap_or(json!(0)),
                    }),
                ),
                ("turn".to_string(), json!({ "status": "completed" })),
            ]
        }
        "turn.failed" => {
            let message = record
                .get("error")
                .and_then(|error| error.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("The agent turn failed.");
            vec![
                ("error".to_string(), json!({ "message": message })),
                ("turn".to_string(), json!({ "status": "failed" })),
            ]
        }
        "error" => vec![(
            "error".to_string(),
            json!({
                "message": record.get("message").and_then(Value::as_str).unwrap_or("The agent reported an error."),
            }),
        )],
        "item.started" | "item.updated" | "item.completed" => {
            let Some(item) = record.get("item") else {
                return vec![("system".to_string(), json!({ "raw": record }))];
            };
            normalize_item(item)
        }
        _ => vec![("system".to_string(), json!({ "raw": record }))],
    }
}

fn normalize_item(item: &Value) -> Vec<(String, Value)> {
    let item_type = item.get("type").and_then(Value::as_str).unwrap_or_default();
    let id = item.get("id").cloned().unwrap_or(Value::Null);
    match item_type {
        "agent_message" => vec![(
            "message".to_string(),
            json!({
                "text": item.get("text").and_then(Value::as_str).unwrap_or_default(),
                "itemId": id,
            }),
        )],
        "reasoning" => vec![(
            "reasoning".to_string(),
            json!({
                "text": item.get("text").and_then(Value::as_str).unwrap_or_default(),
                "itemId": id,
            }),
        )],
        "command_execution" => vec![(
            "command".to_string(),
            json!({
                "itemId": id,
                "command": item.get("command").cloned().unwrap_or(Value::Null),
                "output": item.get("aggregated_output").cloned().unwrap_or(Value::Null),
                "exitCode": item.get("exit_code").cloned().unwrap_or(Value::Null),
                "status": item.get("status").cloned().unwrap_or(Value::Null),
            }),
        )],
        "file_change" => vec![(
            "file_change".to_string(),
            json!({
                "itemId": id,
                "changes": item.get("changes").cloned().unwrap_or_else(|| json!([])),
                "status": item.get("status").cloned().unwrap_or(Value::Null),
            }),
        )],
        "mcp_tool_call" => vec![(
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
        "error" => {
            let message = item
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("The agent reported an error.");
            // Codex reports an unknown custom model as an item error. It is a
            // one-time metadata warning, not a failed turn, and repeating it as
            // an error on every turn would train the reader to ignore errors.
            let kind = if message.starts_with("Model metadata for ")
                && message.contains("Defaulting to fallback metadata")
            {
                "notice"
            } else {
                "error"
            };
            vec![(kind.to_string(), json!({ "message": message }))]
        }
        _ => vec![(
            "system".to_string(),
            json!({ "raw": item, "itemType": item_type }),
        )],
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{is_obsolete_notice, normalize_codex, AgentEvent};

    #[test]
    fn thread_and_turn_records_become_runtime_events() {
        let started = normalize_codex(&json!({
            "type": "thread.started",
            "thread_id": "thread-1"
        }));
        assert_eq!(started[0].0, "session");
        assert_eq!(started[0].1["codexThreadId"], "thread-1");

        let turn = normalize_codex(&json!({
            "type": "turn.completed",
            "usage": { "input_tokens": 10, "output_tokens": 4 }
        }));
        assert_eq!(turn[0].0, "usage");
        assert_eq!(turn[0].1["inputTokens"], 10);
        assert_eq!(turn[1].0, "turn");
        assert_eq!(turn[1].1["status"], "completed");
    }

    #[test]
    fn completed_items_keep_their_shape() {
        let message = normalize_codex(&json!({
            "type": "item.completed",
            "item": { "id": "i1", "type": "agent_message", "text": "done" }
        }));
        assert_eq!(message[0].0, "message");
        assert_eq!(message[0].1["text"], "done");

        let command = normalize_codex(&json!({
            "type": "item.completed",
            "item": {
                "id": "i2",
                "type": "command_execution",
                "command": "npm test",
                "aggregated_output": "ok",
                "exit_code": 0,
                "status": "completed"
            }
        }));
        assert_eq!(command[0].0, "command");
        assert_eq!(command[0].1["command"], "npm test");
        assert_eq!(command[0].1["exitCode"], 0);
    }

    #[test]
    fn unknown_records_degrade_to_a_system_event() {
        let events = normalize_codex(&json!({ "type": "brand.new.record", "value": 1 }));
        assert_eq!(events[0].0, "system");
        assert_eq!(events[0].1["raw"]["type"], "brand.new.record");
    }

    #[test]
    fn model_metadata_warning_is_a_notice_not_an_error() {
        let events = normalize_codex(&json!({
            "type": "item.completed",
            "item": {
                "id": "i1",
                "type": "error",
                "message": "Model metadata for `custom-model` not found. Defaulting to fallback metadata; this can degrade performance and cause issues."
            }
        }));
        assert_eq!(events[0].0, "notice");

        let failure = normalize_codex(&json!({
            "type": "item.completed",
            "item": { "id": "i2", "type": "error", "message": "sandbox denied the command" }
        }));
        assert_eq!(failure[0].0, "error");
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
