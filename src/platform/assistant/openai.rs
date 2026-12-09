use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use laravel::http::client;
use laravel::stream::StreamExt;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedSender;

use crate::platform::assistant::Event;
use crate::platform::assistant::config::Provider;
use crate::platform::assistant::messages::{FunctionCall, Msg, ToolCall, truncate};

#[derive(Debug)]
pub struct AgentError {
    pub code: &'static str,
    pub message: String,
}

impl AgentError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

#[derive(Default)]
pub struct Turn {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
    pub finish_reason: String,
    pub prompt_tokens: usize,
    pub completion_tokens: usize,
    pub reasoning_tokens: usize,
    pub cached_tokens: usize,
    pub saw_usage: bool,
    pub decode_ms: u64,
}

#[derive(Deserialize, Default)]
struct Chunk {
    #[serde(default)]
    choices: Vec<ChunkChoice>,
    usage: Option<ChunkUsage>,
}

#[derive(Deserialize, Default)]
struct ChunkChoice {
    #[serde(default)]
    delta: Delta,
    finish_reason: Option<String>,
}

#[derive(Deserialize, Default)]
struct Delta {
    content: Option<String>,
    /// DeepSeek-style gateways put thinking text here; it is forwarded as its
    /// own event and never replayed as the assistant's answer.
    reasoning_content: Option<String>,
    #[serde(default)]
    tool_calls: Vec<ToolCallDelta>,
}

#[derive(Deserialize)]
struct ToolCallDelta {
    #[serde(default)]
    index: u64,
    id: Option<String>,
    function: Option<FunctionDelta>,
}

#[derive(Deserialize)]
struct FunctionDelta {
    name: Option<String>,
    arguments: Option<String>,
}

#[derive(Deserialize, Default)]
struct ChunkUsage {
    #[serde(default)]
    prompt_tokens: usize,
    #[serde(default)]
    completion_tokens: usize,
    #[serde(default)]
    prompt_tokens_details: Option<PromptTokenDetails>,
    #[serde(default)]
    completion_tokens_details: Option<CompletionTokenDetails>,
    #[serde(default)]
    prompt_cache_hit_tokens: Option<usize>,
}

#[derive(Deserialize, Default)]
struct PromptTokenDetails {
    #[serde(default)]
    cached_tokens: Option<usize>,
}

#[derive(Deserialize, Default)]
struct CompletionTokenDetails {
    #[serde(default)]
    reasoning_tokens: Option<usize>,
}

fn request_body(
    model: &str,
    system: &str,
    tools: &Value,
    messages: &[Msg],
    max_tokens: usize,
    thinking: Option<&str>,
) -> Value {
    let mut wire: Vec<Value> = Vec::with_capacity(messages.len() + 1);
    if !system.trim().is_empty() {
        wire.push(json!({ "role": "system", "content": system }));
    }
    for message in messages {
        wire.push(serde_json::to_value(message).unwrap_or(Value::Null));
    }

    let mut body = json!({
        "model": model,
        "messages": wire,
        "stream": true,
        "max_tokens": max_tokens,
        "stream_options": { "include_usage": true },
    });
    if tools.as_array().is_some_and(|items| !items.is_empty()) {
        body["tools"] = tools.clone();
        body["tool_choice"] = json!("auto");
    }
    if let Some(effort) = thinking.filter(|value| !value.trim().is_empty()) {
        body["reasoning_effort"] = json!(effort);
    }
    body
}

const MAX_ATTEMPTS: u32 = 3;

fn retryable_status(status: u16) -> bool {
    matches!(status, 408 | 409 | 425 | 429 | 500 | 502 | 503 | 504)
}

/// A 429 or 403 whose body names billing or quota is not a burst limit:
/// retrying only delays the message the admin needs to read.
fn quota_exhausted(status: u16, detail: &str) -> bool {
    if status != 429 && status != 403 {
        return false;
    }
    let detail = detail.to_ascii_lowercase();
    [
        "insufficient_user_quota",
        "insufficient_quota",
        "quota exhausted",
        "billing",
        "credit",
        "payment required",
    ]
    .iter()
    .any(|needle| detail.contains(needle))
}

/// Streams one completion, forwarding deltas as they arrive and returning the
/// assembled turn. Tool call arguments arrive in fragments keyed by index, so
/// they are concatenated before the turn is handed back.
#[allow(clippy::too_many_arguments)]
pub async fn stream_chat(
    provider: &Provider,
    model: &str,
    system: &str,
    tools: &Value,
    messages: &[Msg],
    max_tokens: usize,
    thinking: Option<&str>,
    tx: &UnboundedSender<Event>,
) -> Result<Turn, AgentError> {
    let url = format!("{}/chat/completions", provider.base_url);
    let mut include_usage = true;
    let mut thinking = thinking;
    let mut attempt = 0;

    loop {
        attempt += 1;
        let mut body = request_body(model, system, tools, messages, max_tokens, thinking);
        if !include_usage && let Some(entries) = body.as_object_mut() {
            entries.remove("stream_options");
        }

        let response = match client::post(&url)
            .token(&provider.api_key)
            .json(&body)
            .timeout(std::time::Duration::from_secs(195))
            .stream()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                if attempt < MAX_ATTEMPTS {
                    tokio::time::sleep(Duration::from_millis(400 * u64::from(attempt))).await;
                    continue;
                }
                return Err(AgentError::new("provider_unreachable", error.to_string()));
            }
        };

        if !response.successful() {
            let status = response.status().as_u16();
            let detail = response
                .into_response()
                .await
                .map(|response| response.text().into_owned())
                .unwrap_or_default();

            // Some OpenAI-compatible servers reject `stream_options` outright.
            if include_usage && status == 400 && detail.contains("stream_options") {
                include_usage = false;
                continue;
            }
            // A gateway with a different reasoning scale rejects the policy;
            // leaving the field out is the portable fallback.
            if thinking.is_some() && status == 400 && detail.contains("reasoning_effort") {
                thinking = None;
                continue;
            }
            if quota_exhausted(status, &detail) {
                return Err(AgentError::new(
                    "provider_quota",
                    format!(
                        "The provider rejected this run because of quota or billing: {}. Top up \
                         the provider account or switch provider/model in the AI Chat settings.",
                        truncate(&detail, 240, "…")
                    ),
                ));
            }
            if retryable_status(status) && attempt < MAX_ATTEMPTS {
                tokio::time::sleep(Duration::from_millis(400 * u64::from(attempt))).await;
                continue;
            }
            return Err(AgentError::new(
                "provider_error",
                format!("Provider mengembalikan {status}: {}", truncate(&detail, 400, "…")),
            ));
        }

        return read_stream(response, tx).await;
    }
}

async fn read_stream(
    response: laravel::http::client::StreamedResponse,
    tx: &UnboundedSender<Event>,
) -> Result<Turn, AgentError> {
    let mut turn = Turn::default();
    let mut calls: BTreeMap<u64, (String, String, String)> = BTreeMap::new();
    let mut events = response.events();
    let mut first: Option<Instant> = None;
    let mut last: Option<Instant> = None;

    while let Some(event) = events.next().await {
        let event = event.map_err(|error| AgentError::new("provider_unreachable", error.to_string()))?;
        let payload = event.data().trim();
        if payload.is_empty() {
            continue;
        }
        if payload == "[DONE]" {
            turn.decode_ms = decode_ms(&first, &last);
            return complete(turn, calls);
        }

        let parsed: Chunk = match serde_json::from_str(payload) {
            Ok(value) => value,
            // A malformed frame is not worth killing a paid run over.
            Err(_) => continue,
        };

        if let Some(usage) = parsed.usage {
            turn.saw_usage = true;
            turn.prompt_tokens = turn.prompt_tokens.max(usage.prompt_tokens);
            turn.completion_tokens = turn.completion_tokens.max(usage.completion_tokens);
            if let Some(details) = usage.completion_tokens_details
                && let Some(reasoning) = details.reasoning_tokens
            {
                turn.reasoning_tokens = turn.reasoning_tokens.max(reasoning);
            }
            let cached = usage
                .prompt_tokens_details
                .and_then(|details| details.cached_tokens)
                .or(usage.prompt_cache_hit_tokens)
                .unwrap_or(0);
            turn.cached_tokens = turn.cached_tokens.max(cached);
        }

        let now = Instant::now();
        let mut emitted = false;
        for choice in parsed.choices {
            if let Some(reasoning) = choice.delta.reasoning_content
                && !reasoning.is_empty()
            {
                let _ = tx.send(Event::Reasoning { delta: reasoning });
                emitted = true;
            }
            if let Some(text) = choice.delta.content
                && !text.is_empty()
            {
                turn.content.push_str(&text);
                let _ = tx.send(Event::Text { delta: text });
                emitted = true;
            }
            for call in choice.delta.tool_calls {
                emitted = true;
                let entry = calls.entry(call.index).or_default();
                set_identity(&mut entry.0, call.id);
                if let Some(function) = call.function {
                    set_identity(&mut entry.1, function.name);
                    if let Some(arguments) = function.arguments {
                        entry.2.push_str(&arguments);
                    }
                }
            }
            if let Some(reason) = choice.finish_reason {
                turn.finish_reason = reason;
            }
        }
        if emitted {
            first.get_or_insert(now);
            last = Some(now);
        }
    }

    turn.decode_ms = decode_ms(&first, &last);
    if turn.finish_reason.is_empty() {
        return Err(AgentError::new(
            "stream_truncated",
            "The provider closed the stream before the answer finished, so this reply is incomplete.",
        ));
    }
    complete(turn, calls)
}

fn complete(turn: Turn, calls: BTreeMap<u64, (String, String, String)>) -> Result<Turn, AgentError> {
    let turn = finish(turn, calls);
    if turn.finish_reason == "tool_calls" && turn.tool_calls.is_empty() {
        return Err(AgentError::new(
            "provider_protocol_error",
            "The model asked for a tool but sent no usable call.",
        ));
    }
    Ok(turn)
}

fn decode_ms(first: &Option<Instant>, last: &Option<Instant>) -> u64 {
    match (first, last) {
        (Some(first), Some(last)) => last.duration_since(*first).as_millis() as u64,
        _ => 0,
    }
}

fn finish(mut turn: Turn, calls: BTreeMap<u64, (String, String, String)>) -> Turn {
    turn.tool_calls = calls
        .into_values()
        .filter(|(_, name, _)| !name.is_empty())
        .map(|(id, name, arguments)| ToolCall {
            id: if id.is_empty() { format!("call_{name}") } else { id },
            kind: "function".to_owned(),
            function: FunctionCall {
                name,
                arguments: if arguments.trim().is_empty() {
                    "{}".to_owned()
                } else {
                    arguments
                },
            },
        })
        .collect();
    turn
}

/// Identifiers are repeated in full by some gateways, so the last value wins.
fn set_identity(slot: &mut String, value: Option<String>) {
    if let Some(value) = value
        && !value.is_empty()
    {
        *slot = value;
    }
}
