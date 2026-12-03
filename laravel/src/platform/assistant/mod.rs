pub mod catalog;
pub mod config;
pub mod messages;
pub mod openai;
pub mod provider;
pub mod run;
pub mod store;
pub mod tools;

/// One frame on the chat stream. Every field is additive so an older dashboard
/// can ignore a frame it does not render yet.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Step {
        step: usize,
    },
    Reasoning {
        delta: String,
    },
    Text {
        delta: String,
    },
    ToolCall {
        id: String,
        name: String,
        input: serde_json::Value,
    },
    ToolResult {
        id: String,
        ok: bool,
        ms: u64,
        output: String,
        truncated: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        summary: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        href: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    Context {
        window: usize,
        prompt: usize,
        completion: usize,
        dropped: usize,
        overhead: usize,
        estimated: bool,
        reasoning: usize,
        cached: usize,
    },
    Compacted {
        dropped: usize,
        shrunk: usize,
    },
    Done {
        reason: String,
        prompt: usize,
        completion: usize,
        steps: usize,
        decode_ms: u64,
        /// The id the assistant message was stored under, so the client can
        /// replace its optimistic id without reloading the transcript.
        message_id: String,
    },
    Error {
        code: String,
        message: String,
    },
}
