use std::collections::BTreeMap;
use std::time::Instant;

use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::config::Config;
use crate::context::{FunctionCall, Msg, ToolCall};

#[derive(Debug)]
pub struct AgentError {
    pub code: &'static str,
    pub message: String,
}

impl AgentError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl From<reqwest::Error> for AgentError {
    fn from(error: reqwest::Error) -> Self {
        AgentError::new("provider_unreachable", error.to_string())
    }
}

#[derive(Default)]
pub struct Turn {
    pub content: String,
    /// Provider reasoning, kept out of `content` so it is never replayed as an
    /// assistant answer or counted as a tool call.
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub finish_reason: String,
    pub prompt_tokens: usize,
    pub completion_tokens: usize,
    pub reasoning_tokens: usize,
    pub cached_tokens: usize,
    pub saw_usage: bool,
    /// Wall time between the first and last streamed fragment. Roughly the
    /// decode window: it leaves out queueing and time to the first token.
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
    /// DeepSeek/9router put the thinking text here; it is separate from the
    /// answer and must be forwarded as its own event.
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
    /// DeepSeek reports the cache hit at the top level as well.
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
    include_usage: bool,
) -> Value {
    let mut wire: Vec<Value> = Vec::with_capacity(messages.len() + 1);
    if !system.trim().is_empty() {
        wire.push(json!({ "role": "system", "content": system }));
    }
    for message in messages {
        // `Msg` is already the OpenAI shape, so serialisation is the conversion.
        wire.push(serde_json::to_value(message).unwrap_or(Value::Null));
    }

    let mut body = json!({
        "model": model,
        "messages": wire,
        "stream": true,
        "max_tokens": max_tokens,
    });
    if tools.as_array().map(|items| !items.is_empty()).unwrap_or(false) {
        body["tools"] = tools.clone();
        body["tool_choice"] = json!("auto");
    }
    // The provider default is thinking enabled, which costs seconds before the
    // first token. The Control Plane sends an explicit policy on every run.
    if let Some(effort) = thinking.filter(|value| !value.trim().is_empty()) {
        body["reasoning_effort"] = json!(effort);
    }
    if include_usage {
        body["stream_options"] = json!({ "include_usage": true });
    }
    body
}

/// Streams one completion, forwarding text deltas as they arrive and returning
/// the assembled assistant turn. Tool call arguments arrive in fragments keyed
/// by index, so they are concatenated before the turn is handed back.
pub async fn stream_chat(
    client: &reqwest::Client,
    config: &Config,
    model: &str,
    system: &str,
    tools: &Value,
    messages: &[Msg],
    max_tokens: usize,
    thinking: Option<&str>,
    mut on_reasoning: impl FnMut(&str),
    mut on_text: impl FnMut(&str),
) -> Result<Turn, AgentError> {
    let url = format!("{}/chat/completions", config.provider_base_url);
    let mut attempt = 0;

    loop {
        attempt += 1;
        let body = request_body(
            model,
            system,
            tools,
            messages,
            max_tokens,
            thinking,
            config.include_usage && attempt == 1,
        );

        let response = client
            .post(&url)
            .bearer_auth(&config.provider_api_key)
            .json(&body)
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let detail = response.text().await.unwrap_or_default();
            // Some OpenAI-compatible servers reject `stream_options` outright.
            // Retrying once without it is cheaper than making it a deployment
            // decision for every provider.
            if attempt == 1 && status.as_u16() == 400 && detail.contains("stream_options") {
                continue;
            }
            return Err(AgentError::new(
                "provider_error",
                format!("provider returned {status}: {}", trim(&detail, 400)),
            ));
        }

        return read_stream(response, &mut on_reasoning, &mut on_text).await;
    }
}

async fn read_stream(
    response: reqwest::Response,
    on_reasoning: &mut impl FnMut(&str),
    on_text: &mut impl FnMut(&str),
) -> Result<Turn, AgentError> {
    let mut turn = Turn::default();
    let mut calls: BTreeMap<u64, (String, String, String)> = BTreeMap::new();
    let mut buffer: Vec<u8> = Vec::new();
    let mut stream = response.bytes_stream();
    let mut first: Option<Instant> = None;
    let mut last: Option<Instant> = None;

    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        buffer.extend_from_slice(&chunk);

        while let Some(newline) = buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..=newline).collect();
            let line = String::from_utf8_lossy(&line);
            let line = line.trim();
            let Some(payload) = line.strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if payload.is_empty() {
                continue;
            }
            if payload == "[DONE]" {
                turn.decode_ms = decode_ms(&first, &last);
                return Ok(finish(turn, calls));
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
                if let Some(details) = usage.completion_tokens_details {
                    if let Some(reasoning) = details.reasoning_tokens {
                        turn.reasoning_tokens = turn.reasoning_tokens.max(reasoning);
                    }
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
                if let Some(reasoning) = choice.delta.reasoning_content {
                    if !reasoning.is_empty() {
                        turn.reasoning.push_str(&reasoning);
                        on_reasoning(&reasoning);
                        emitted = true;
                    }
                }
                if let Some(text) = choice.delta.content {
                    if !text.is_empty() {
                        turn.content.push_str(&text);
                        on_text(&text);
                        emitted = true;
                    }
                }
                for call in choice.delta.tool_calls {
                    emitted = true;
                    let entry = calls.entry(call.index).or_default();
                    if let Some(id) = call.id {
                        if !id.is_empty() {
                            entry.0 = id;
                        }
                    }
                    if let Some(function) = call.function {
                        if let Some(name) = function.name {
                            if !name.is_empty() {
                                entry.1.push_str(&name);
                            }
                        }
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
    }

    turn.decode_ms = decode_ms(&first, &last);
    Ok(finish(turn, calls))
}

/// Milliseconds between the first and last streamed fragment. Zero when the
/// provider answered in a single frame, which is too coarse to average.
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
            id: if id.is_empty() {
                format!("call_{name}")
            } else {
                id
            },
            kind: "function".to_string(),
            function: FunctionCall {
                name,
                arguments: if arguments.trim().is_empty() {
                    "{}".to_string()
                } else {
                    arguments
                },
            },
        })
        .collect();
    turn
}

fn trim(text: &str, limit: usize) -> String {
    let mut out: String = text.chars().take(limit).collect();
    if text.chars().count() > limit {
        out.push('…');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sends_the_explicit_thinking_policy() {
        let body = request_body("m", "sys", &json!([]), &[], 128, Some("none"), true);

        assert_eq!(body["reasoning_effort"], "none");
        assert_eq!(body["stream_options"]["include_usage"], true);
    }

    #[test]
    fn omits_thinking_when_the_model_does_not_reason() {
        let body = request_body("m", "sys", &json!([]), &[], 128, None, false);

        assert!(body.get("reasoning_effort").is_none());
        assert!(body.get("stream_options").is_none());
    }

    #[test]
    fn parses_reasoning_content_and_usage_details() {
        let chunk: Chunk = serde_json::from_str(
            r#"{"choices":[{"delta":{"reasoning_content":"checking"}}]}"#,
        )
        .expect("reasoning chunk parses");
        assert_eq!(
            chunk.choices[0].delta.reasoning_content.as_deref(),
            Some("checking")
        );

        let usage: Chunk = serde_json::from_str(
            r#"{"choices":[],"usage":{
                "prompt_tokens": 10,
                "completion_tokens": 5,
                "prompt_tokens_details": {"cached_tokens": 7},
                "completion_tokens_details": {"reasoning_tokens": 3}
            }}"#,
        )
        .expect("usage chunk parses");
        let usage = usage.usage.expect("usage present");

        assert_eq!(
            usage
                .completion_tokens_details
                .and_then(|details| details.reasoning_tokens),
            Some(3)
        );
        assert_eq!(
            usage
                .prompt_tokens_details
                .and_then(|details| details.cached_tokens),
            Some(7)
        );
    }
}
