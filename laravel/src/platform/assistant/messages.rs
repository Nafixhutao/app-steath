use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One OpenAI chat message. The provider expects this shape verbatim, so the
/// wire type is also the domain type.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "role", rename_all = "lowercase")]
pub enum Msg {
    System {
        content: String,
    },
    User {
        content: UserContent,
    },
    Assistant {
        #[serde(skip_serializing_if = "Option::is_none")]
        content: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        tool_calls: Vec<ToolCall>,
    },
    Tool {
        tool_call_id: String,
        content: String,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum UserContent {
    Text(String),
    Parts(Vec<Value>),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub function: FunctionCall,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FunctionCall {
    pub name: String,
    pub arguments: String,
}

impl Msg {
    #[must_use]
    pub fn user(content: impl Into<String>) -> Self {
        Self::User {
            content: UserContent::Text(content.into()),
        }
    }

    #[must_use]
    pub fn tokens(&self) -> usize {
        match self {
            Self::System { content } => estimate(content),
            Self::User { content } => content.tokens() + 4,
            Self::Assistant { content, tool_calls } => {
                content.as_deref().map_or(0, estimate)
                    + tool_calls
                        .iter()
                        .map(|call| estimate(&call.function.name) + estimate(&call.function.arguments) + 8)
                        .sum::<usize>()
                    + 4
            }
            Self::Tool { content, .. } => estimate(content) + 4,
        }
    }
}

impl UserContent {
    fn text(&self) -> Option<&str> {
        match self {
            Self::Text(text) => Some(text),
            Self::Parts(parts) => parts.iter().find_map(|part| {
                (part.get("type").and_then(Value::as_str) == Some("text"))
                    .then(|| part.get("text").and_then(Value::as_str))
                    .flatten()
            }),
        }
    }

    fn tokens(&self) -> usize {
        match self {
            Self::Text(text) => estimate(text),
            Self::Parts(parts) => parts
                .iter()
                .map(|part| match part.get("type").and_then(Value::as_str) {
                    Some("text") => part.get("text").and_then(Value::as_str).map_or(0, estimate),
                    // Image cost depends on provider tiling, not base64 length;
                    // one image is billed like roughly a thousand text tokens.
                    _ => 1_024,
                })
                .sum(),
        }
    }

    fn truncate_text(&mut self, chars: usize, reason: &str) {
        if let Self::Text(text) = self
            && text.chars().count() > chars
        {
            let marker = truncation_marker(text, chars, reason);
            *text = truncate(text, chars, &marker);
        }
    }
}

/// A bare "truncated" marker hides whether one line or a whole log is missing,
/// so the model cannot tell how much evidence it lost. The marker names the
/// original size and line count, like Codex's truncation notices.
fn truncation_marker(text: &str, kept: usize, reason: &str) -> String {
    let lines = text.lines().count();
    format!(
        "\n…[{reason}: kept {kept} of {} characters ({lines} line{})]",
        text.chars().count(),
        if lines == 1 { "" } else { "s" }
    )
}

#[must_use]
pub fn estimate(text: &str) -> usize {
    let mut ascii = 0usize;
    let mut other = 0usize;
    for ch in text.chars() {
        if ch.is_ascii() {
            ascii += 1;
        } else {
            other += 1;
        }
    }
    // ASCII prose averages ~4 characters per token and JSON closer to 3, so 3.5
    // is the conservative middle; non-Latin scripts are near one token per
    // character. The constant covers role/framing tokens per message.
    ((ascii as f64) / 3.5).ceil() as usize + other + 4
}

#[must_use]
pub fn truncate(text: &str, max_chars: usize, marker: &str) -> String {
    if text.chars().count() <= max_chars {
        return text.to_owned();
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push_str(marker);
    out
}

pub struct Compaction {
    pub messages: Vec<Msg>,
    pub dropped: usize,
    pub shrunk: usize,
}

/// Keeps the conversation inside the model window. Two stages, cheapest first:
/// old tool results are truncated in place, then the oldest turns are dropped.
/// The kept suffix never starts with a `tool` message, because an orphaned tool
/// result makes the provider reject the whole request.
#[must_use]
pub fn compact(messages: Vec<Msg>, budget: usize) -> Compaction {
    let total: usize = messages.iter().map(Msg::tokens).sum();
    if total <= budget {
        return Compaction {
            messages,
            dropped: 0,
            shrunk: 0,
        };
    }

    let mut shrunk = 0usize;
    let keep_recent = messages.len().saturating_sub(4);
    let mut stage1 = Vec::with_capacity(messages.len());
    for (index, message) in messages.into_iter().enumerate() {
        if index < keep_recent
            && let Msg::Tool { tool_call_id, content } = &message
            && content.chars().count() > 600
        {
            shrunk += 1;
            let marker = truncation_marker(content, 600, "older tool output truncated");
            stage1.push(Msg::Tool {
                tool_call_id: tool_call_id.clone(),
                content: truncate(content, 600, &marker),
            });
            continue;
        }
        stage1.push(message);
    }

    if stage1.iter().map(Msg::tokens).sum::<usize>() <= budget {
        return Compaction {
            messages: stage1,
            dropped: 0,
            shrunk,
        };
    }

    let mut kept: Vec<Msg> = Vec::new();
    let mut used = 0usize;
    for message in stage1.iter().rev() {
        let cost = message.tokens();
        if used + cost > budget && !kept.is_empty() {
            break;
        }
        used += cost;
        kept.push(message.clone());
        if used >= budget {
            break;
        }
    }
    kept.reverse();

    while matches!(kept.first(), Some(Msg::Tool { .. })) {
        kept.remove(0);
    }

    // A single oversized user turn is the one case where dropping cannot help:
    // trim it rather than send a request the provider will reject.
    if let Some(Msg::User { content }) = kept.last_mut()
        && content.tokens() > budget
    {
        content.truncate_text(budget.saturating_mul(3), "truncated to fit the model context");
    }

    let dropped = stage1.len().saturating_sub(kept.len());
    if dropped > 0 && kept.iter().all(|message| !matches!(message, Msg::User { .. })) {
        // Dropping the newest question and replacing it with a canned one makes
        // the model answer something nobody asked. Keep that turn, trimmed.
        match stage1.iter().rev().find(|message| matches!(message, Msg::User { .. })) {
            Some(Msg::User { content }) => {
                let mut content = content.clone();
                content.truncate_text(budget.saturating_mul(3), "truncated to fit the model context");
                kept.push(Msg::User { content });
            }
            _ => kept.push(Msg::user(
                "Continue with the tools available; earlier context was trimmed.",
            )),
        }
    }
    if dropped > 0 {
        kept.insert(
            0,
            Msg::System {
                content: format!(
                    "{} earlier message(s) were removed to fit this model's context window. \
                     Re-run a tool if you still need that evidence, and say so when the answer \
                     depends on data you no longer have.",
                    dropped
                ),
            },
        );
    }

    Compaction {
        messages: kept,
        dropped,
        shrunk,
    }
}

/// Where to cut a conversation so the newest part fits in `keep_budget`. The
/// kept suffix must contain the newest user turn and must not begin with an
/// orphaned tool result.
#[must_use]
pub fn split_for_summary(messages: &[Msg], keep_budget: usize) -> usize {
    let mut used = 0usize;
    let mut split = messages.len();
    for (index, message) in messages.iter().enumerate().rev() {
        let cost = message.tokens();
        if used + cost > keep_budget && split < messages.len() {
            break;
        }
        used += cost;
        split = index;
    }

    while split < messages.len() && matches!(messages[split], Msg::Tool { .. }) {
        split += 1;
    }

    if let Some(last_user) = messages.iter().rposition(|message| matches!(message, Msg::User { .. })) {
        split = split.min(last_user);
    }

    if split == 0 {
        return 0;
    }
    if !messages[..split]
        .iter()
        .any(|message| matches!(message, Msg::User { .. } | Msg::Assistant { .. }))
    {
        return 0;
    }
    split
}

#[must_use]
pub fn transcript(messages: &[Msg], max_chars: usize) -> String {
    let marker = "\n…[transcript truncated before summarising]";
    let marker_len = marker.chars().count();
    let mut out = String::new();
    let mut cut = false;
    for message in messages {
        let rendered = match message {
            Msg::System { content } => format!("[system]\n{content}\n"),
            Msg::User { content } => format!("[user]\n{}\n", content.text().unwrap_or("[image attachment]")),
            Msg::Assistant { content, tool_calls } => {
                let mut block = String::from("[assistant]\n");
                if let Some(text) = content.as_deref().filter(|text| !text.trim().is_empty()) {
                    block.push_str(text);
                    block.push('\n');
                }
                for call in tool_calls {
                    block.push_str(&format!(
                        "[tool call {} {}]\n",
                        call.function.name, call.function.arguments
                    ));
                }
                block
            }
            Msg::Tool { tool_call_id, content } => format!("[tool result {tool_call_id}]\n{content}\n"),
        };
        if !out.is_empty() && out.chars().count() + rendered.chars().count() + marker_len > max_chars {
            cut = true;
            break;
        }
        out.push_str(&rendered);
    }
    if cut {
        out.push_str(marker);
    }
    truncate(&out, max_chars, marker)
}

/// Rebuilds the provider transcript from the stored UIMessage parts. Tool parts
/// carry the exact output the model read, so a later turn replays evidence
/// without a second database lookup.
#[must_use]
pub fn from_parts(messages: &[Value]) -> Vec<Msg> {
    let mut wire = Vec::new();

    for message in messages {
        let role = message.get("role").and_then(Value::as_str).unwrap_or_default();
        let parts = message
            .get("parts")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        match role {
            "user" => {
                let text = parts
                    .iter()
                    .filter(|part| part.get("type").and_then(Value::as_str) == Some("text"))
                    .filter_map(|part| part.get("text").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join("\n");
                if !text.trim().is_empty() {
                    wire.push(Msg::user(text));
                }
            }
            "assistant" => {
                let text = parts
                    .iter()
                    .filter(|part| part.get("type").and_then(Value::as_str) == Some("text"))
                    .filter_map(|part| part.get("text").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join("");

                let mut calls = Vec::new();
                let mut results = Vec::new();
                for part in &parts {
                    let Some(kind) = part.get("type").and_then(Value::as_str) else {
                        continue;
                    };
                    if !kind.starts_with("tool-") {
                        continue;
                    }
                    let name = part
                        .get("toolName")
                        .and_then(Value::as_str)
                        .or_else(|| kind.strip_prefix("tool-"))
                        .unwrap_or("tool")
                        .to_owned();
                    let id = part
                        .get("toolCallId")
                        .and_then(Value::as_str)
                        .unwrap_or("call")
                        .to_owned();
                    let input = part
                        .get("input")
                        .cloned()
                        .unwrap_or_else(|| Value::Object(Default::default()));
                    calls.push(ToolCall {
                        id: id.clone(),
                        kind: "function".to_owned(),
                        function: FunctionCall {
                            name,
                            arguments: input.to_string(),
                        },
                    });
                    // The tool part's `output` is what the model read. A call
                    // without an output yet must not become an orphan marker.
                    if let Some(output) = part.get("output") {
                        let text = output
                            .get("text")
                            .and_then(Value::as_str)
                            .map(str::to_owned)
                            .unwrap_or_else(|| output.to_string());
                        results.push(Msg::Tool {
                            tool_call_id: id,
                            content: text,
                        });
                    }
                }

                if !text.trim().is_empty() || !calls.is_empty() {
                    wire.push(Msg::Assistant {
                        content: (!text.trim().is_empty()).then_some(text),
                        tool_calls: calls,
                    });
                    wire.extend(results);
                }
            }
            _ => {}
        }
    }

    wire
}

/// Builds a short conversation title from the first user text, so the sidebar
/// does not show "New conversation" forever.
#[must_use]
pub fn title_from(messages: &[Value]) -> Option<String> {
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
