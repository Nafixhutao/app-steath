use std::collections::BTreeMap;
use std::time::Instant;

use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::config::{Config, Provider};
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

/// How many times one completion may be attempted. Only transport failures and
/// statuses that mean "try later" are retried; a 4xx the provider will keep
/// returning is surfaced on the first attempt.
const MAX_ATTEMPTS: u32 = 3;
const MAX_RETRY_AFTER_SECONDS: u64 = 10;

fn retryable_status(status: u16) -> bool {
    matches!(status, 408 | 409 | 425 | 429 | 500 | 502 | 503 | 504)
}

/// Some OpenAI-compatible gateways accept only their own reasoning levels and
/// reject the `"none"` policy. Omitting the field is the portable fallback.
fn rejects_reasoning_effort(status: u16, detail: &str) -> bool {
    status == 400 && detail.contains("reasoning_effort")
}

/// A 429 or 403 whose body names billing or quota is not a burst limit:
/// retrying it three times only delays the message the admin needs to read.
/// Rate limits ("too many requests", "rate limit reached") stay retryable.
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

/// The raw `Retry-After` value, including waits too long to hold a request
/// open. The caller decides whether to wait or to surface the delay.
fn retry_after_raw(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    headers
        .get("retry-after")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok())
}


/// Honours a short `Retry-After`, otherwise full-jitter exponential backoff so
/// several runs do not retry in lockstep. A long `Retry-After` (a daily quota,
/// not a burst limit) is not worth holding the request open for.
fn retry_delay(attempt: u32, retry_after: Option<u64>) -> std::time::Duration {
    if let Some(seconds) = retry_after {
        return std::time::Duration::from_secs(seconds.max(1));
    }
    let cap_ms = 400u64.saturating_mul(1u64 << attempt.saturating_sub(1).min(4));
    let noise = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.subsec_nanos() as u64 % 250)
        .unwrap_or(0);
    std::time::Duration::from_millis(cap_ms + noise)
}

/// Streams one completion, forwarding text deltas as they arrive and returning
/// the assembled assistant turn. Tool call arguments arrive in fragments keyed
/// by index, so they are concatenated before the turn is handed back.
pub async fn stream_chat(
    client: &reqwest::Client,
    config: &Config,
    provider: &Provider,
    model: &str,
    system: &str,
    tools: &Value,
    messages: &[Msg],
    max_tokens: usize,
    thinking: Option<&str>,
    mut on_reasoning: impl FnMut(&str),
    mut on_text: impl FnMut(&str),
) -> Result<Turn, AgentError> {
    let url = format!("{}/chat/completions", provider.base_url);
    let mut include_usage = config.include_usage;
    let mut thinking = thinking;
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
            include_usage,
        );

        let response = match client
            .post(&url)
            .bearer_auth(&provider.api_key)
            .json(&body)
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                let transient = error.is_timeout() || error.is_connect();
                if transient && attempt < MAX_ATTEMPTS {
                    tokio::time::sleep(retry_delay(attempt, None)).await;
                    continue;
                }
                return Err(error.into());
            }
        };

        if !response.status().is_success() {
            let status = response.status();
            let raw_retry_after = retry_after_raw(response.headers());
            let detail = response.text().await.unwrap_or_default();
            // Some OpenAI-compatible servers reject `stream_options` outright.
            // Retrying once without it is cheaper than making it a deployment
            // decision for every provider.
            if include_usage && status.as_u16() == 400 && detail.contains("stream_options") {
                include_usage = false;
                continue;
            }
            // A gateway with a different reasoning scale rejects `"none"`.
            // Leave the field out instead of failing the whole turn.
            if thinking.is_some() && rejects_reasoning_effort(status.as_u16(), &detail) {
                thinking = None;
                continue;
            }
            // Quota and billing failures are terminal: no amount of backoff
            // fixes them, and the admin needs the real cause, not a timeout.
            if quota_exhausted(status.as_u16(), &detail) {
                return Err(AgentError::new(
                    "provider_quota",
                    format!(
                        "The provider rejected this run for quota or billing reasons: {}. \
                         Top up that provider account or switch provider/model in AI Chat settings.",
                        trim(&detail, 240)
                    ),
                ));
            }
            // A long `Retry-After` means the provider is closed for business,
            // not briefly busy. Waiting would hold the run open past any useful
            // point, so report the delay instead.
            if let Some(seconds) =
                raw_retry_after.filter(|seconds| *seconds > MAX_RETRY_AFTER_SECONDS)
            {
                return Err(AgentError::new(
                    "provider_busy",
                    format!(
                        "The provider asked us to wait {seconds}s before trying again, which is \
                         longer than this run can wait. Try again later or switch models."
                    ),
                ));
            }
            let waitable_retry_after =
                raw_retry_after.filter(|seconds| *seconds <= MAX_RETRY_AFTER_SECONDS);
            if retryable_status(status.as_u16()) && attempt < MAX_ATTEMPTS {
                tokio::time::sleep(retry_delay(attempt, waitable_retry_after)).await;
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
    }

    turn.decode_ms = decode_ms(&first, &last);
    // A provider that closes the stream without `[DONE]` and without a
    // `finish_reason` was cut off mid-answer: the text the admin already saw is
    // only part of a sentence, and any tool call still in flight has a truncated
    // argument string. Say so instead of reporting a successful turn.
    if turn.finish_reason.is_empty() {
        return Err(AgentError::new(
            "stream_truncated",
            "The provider closed the stream before the answer finished, so this reply is \
             incomplete. Try again.",
        ));
    }
    complete(turn, calls)
}

/// Finalises a streamed turn and refuses the shape that must never reach the
/// caller: a reply whose `finish_reason` claims tool calls but kept none, which
/// would otherwise look like a normal answer.
fn complete(
    turn: Turn,
    calls: BTreeMap<u64, (String, String, String)>,
) -> Result<Turn, AgentError> {
    let turn = finish(turn, calls);
    if turn.finish_reason == "tool_calls" && turn.tool_calls.is_empty() {
        return Err(AgentError::new(
            "provider_protocol_error",
            "The model asked to call a tool but sent no usable call, so this turn was stopped. \
             Try again.",
        ));
    }
    Ok(turn)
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

/// Identifiers are repeated in full by some gateways, so the last value wins.
/// Appending would turn one call into `list_deploymentslist_deployments`.
fn set_identity(slot: &mut String, value: Option<String>) {
    if let Some(value) = value {
        if !value.is_empty() {
            *slot = value;
        }
    }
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
    use reqwest::header::{HeaderMap, HeaderValue};
    use serde_json::json;
    use std::time::Duration;

    #[test]
    fn retries_only_statuses_that_can_succeed_later() {
        for status in [408, 409, 425, 429, 500, 502, 503, 504] {
            assert!(retryable_status(status), "{status} should be retried");
        }
        for status in [400, 401, 403, 404, 413, 422] {
            assert!(!retryable_status(status), "{status} should not be retried");
        }
    }

    #[test]
    fn honours_a_short_retry_after_instead_of_backoff() {
        assert_eq!(retry_delay(1, Some(3)), Duration::from_secs(3));
        assert_eq!(retry_delay(1, Some(0)), Duration::from_secs(1));
    }

    #[test]
    fn reads_a_retry_after_even_when_it_is_too_long_to_wait_for() {
        let mut headers = HeaderMap::new();
        headers.insert("retry-after", HeaderValue::from_static("2"));
        assert_eq!(retry_after_raw(&headers), Some(2));

        headers.insert("retry-after", HeaderValue::from_static("120"));
        assert_eq!(retry_after_raw(&headers), Some(120));
        assert!(retry_after_raw(&headers).unwrap() > MAX_RETRY_AFTER_SECONDS);

        headers.insert(
            "retry-after",
            HeaderValue::from_static("Wed, 21 Oct 2015 07:28:00 GMT"),
        );
        assert_eq!(retry_after_raw(&headers), None);
    }

    #[test]
    fn treats_quota_rejections_as_terminal_but_rate_limits_as_retryable() {
        assert!(quota_exhausted(
            429,
            r#"{"error":{"code":"insufficient_user_quota"}}"#
        ));
        assert!(quota_exhausted(
            429,
            "You exceeded your current quota, please check your billing details"
        ));
        assert!(quota_exhausted(403, "payment required"));
        assert!(!quota_exhausted(429, "rate limit reached, please retry"));
        assert!(!quota_exhausted(500, "billing"));
        assert!(!quota_exhausted(400, "insufficient_quota"));
    }

    #[test]
    fn refuses_a_tool_call_turn_that_kept_no_call() {
        let mut turn = Turn::default();
        turn.finish_reason = "tool_calls".to_string();
        let error = match complete(turn, BTreeMap::new()) {
            Ok(_) => panic!("a tool_calls turn with no usable call must fail"),
            Err(error) => error,
        };
        assert_eq!(error.code, "provider_protocol_error");
    }

    #[test]
    fn accepts_a_plain_stop_without_tool_calls() {
        let mut turn = Turn::default();
        turn.finish_reason = "stop".to_string();
        assert!(complete(turn, BTreeMap::new()).is_ok());
    }

    #[test]
    fn repeated_tool_identity_fragments_do_not_double_the_name() {
        // 9router repeats the full name on a later fragment. Appending it would
        // turn `list_deployments` into an unknown tool and orphan the result.
        let mut name = String::new();
        set_identity(&mut name, Some("list_deployments".to_string()));
        set_identity(&mut name, Some("list_deployments".to_string()));
        assert_eq!(name, "list_deployments");

        let mut ignored = "call_1".to_string();
        set_identity(&mut ignored, Some(String::new()));
        assert_eq!(ignored, "call_1");
    }

    #[test]
    fn sends_the_explicit_thinking_policy() {
        let body = request_body("m", "sys", &json!([]), &[], 128, Some("none"), true);

        assert_eq!(body["reasoning_effort"], "none");
        assert_eq!(body["stream_options"]["include_usage"], true);
    }

    #[test]
    fn retries_without_reasoning_effort_when_the_gateway_rejects_it() {
        let detail =
            r#"{"error":{"message":"reasoning_effort must be low, high, xhigh, max, or an integer within [1, 100]"}}"#;

        assert!(rejects_reasoning_effort(400, detail));
        assert!(!rejects_reasoning_effort(400, "some other validation error"));
        assert!(!rejects_reasoning_effort(403, detail));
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
