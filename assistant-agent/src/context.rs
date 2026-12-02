use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A user turn is either plain text or the OpenAI multi-part form used for
/// images. The Control Plane sends whichever shape the transcript needs.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum UserContent {
    Text(String),
    Parts(Vec<Value>),
}

impl UserContent {
    fn text(&self) -> Option<&str> {
        match self {
            UserContent::Text(text) => Some(text),
            UserContent::Parts(parts) => parts.iter().find_map(|part| {
                (part.get("type").and_then(Value::as_str) == Some("text"))
                    .then(|| part.get("text").and_then(Value::as_str))
                    .flatten()
            }),
        }
    }

    fn tokens(&self) -> usize {
        match self {
            UserContent::Text(text) => estimate(text),
            UserContent::Parts(parts) => parts
                .iter()
                .map(|part| match part.get("type").and_then(Value::as_str) {
                    Some("text") => part
                        .get("text")
                        .and_then(Value::as_str)
                        .map(estimate)
                        .unwrap_or(0),
                    // Image cost depends on the provider's tiling, not the base64
                    // length; one image is billed like roughly a thousand text
                    // tokens on the gateways this assistant uses.
                    _ => 1_024,
                })
                .sum(),
        }
    }

    fn truncate_text(&mut self, chars: usize, reason: &str) {
        if let UserContent::Text(text) = self {
            if text.chars().count() > chars {
                let marker = truncation_marker(text, chars, reason);
                *text = truncate(text, chars, &marker);
            }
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

/// One OpenAI chat message. The Control Plane sends this shape and the provider
/// expects it back verbatim, so the wire type is the domain type.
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
    pub fn user(content: impl Into<String>) -> Self {
        Msg::User {
            content: UserContent::Text(content.into()),
        }
    }
}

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

impl Msg {
    pub fn tokens(&self) -> usize {
        match self {
            Msg::System { content } => estimate(content),
            Msg::User { content } => content.tokens() + 4,
            Msg::Assistant {
                content,
                tool_calls,
            } => {
                content.as_deref().map(estimate).unwrap_or(0)
                    + tool_calls
                        .iter()
                        .map(|call| {
                            estimate(&call.function.name)
                                + estimate(&call.function.arguments)
                                + 8
                        })
                        .sum::<usize>()
                    + 4
            }
            Msg::Tool { content, .. } => estimate(content) + 4,
        }
    }
}

/// How much of the model window may be spent on everything that is not the
/// completion: `max_output` is what this run may generate, `reserve` absorbs the
/// estimator's error, and `overhead` is the prompt the gateway inserts itself.
///
/// The result is not floored: when the window cannot hold the system prompt and
/// the tool definitions, the caller reports `context_too_small` instead of
/// sending a request the provider will reject.
pub fn input_budget(window: usize, max_output: usize, reserve: usize, overhead: usize) -> usize {
    window.saturating_sub(max_output + reserve + overhead)
}

pub struct Compaction {
    pub messages: Vec<Msg>,
    pub dropped: usize,
    pub shrunk: usize,
}

/// Keeps the conversation inside the model window.
///
/// Two stages, cheapest first: old tool results are truncated in place, then the
/// oldest turns are dropped. The kept suffix never starts with a `tool` message,
/// because an orphaned tool result makes the provider reject the whole request.
pub fn compact(messages: Vec<Msg>, budget: usize) -> Compaction {
    let total: usize = messages.iter().map(Msg::tokens).sum();
    if total <= budget {
        return Compaction {
            messages,
            dropped: 0,
            shrunk: 0,
        };
    }

    // Stage 1: tool output is the bulkiest and the least reusable part of an old
    // turn. Keep a recognisable prefix so the model can still cite evidence.
    let mut shrunk = 0usize;
    let keep_recent = messages.len().saturating_sub(4);
    let mut stage1 = Vec::with_capacity(messages.len());
    for (index, message) in messages.into_iter().enumerate() {
        if index < keep_recent {
            if let Msg::Tool {
                tool_call_id,
                content,
            } = &message
            {
                if content.chars().count() > 600 {
                    shrunk += 1;
                    let marker = truncation_marker(content, 600, "older tool output truncated");
                    stage1.push(Msg::Tool {
                        tool_call_id: tool_call_id.clone(),
                        content: truncate(content, 600, &marker),
                    });
                    continue;
                }
            }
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

    // Stage 2: keep the newest turns that fit, then walk the window start forward
    // until it no longer begins with an orphaned tool result.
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

    // A single oversized user turn is the one case where dropping cannot help.
    // Trim it rather than sending a request the provider will reject.
    if let Some(Msg::User { content }) = kept.last_mut() {
        if content.tokens() > budget {
            content.truncate_text(
                budget.saturating_mul(3),
                "truncated to fit the model context",
            );
        }
    }

    let dropped = stage1.len().saturating_sub(kept.len());
    if dropped > 0 && kept.iter().all(|m| !matches!(m, Msg::User { .. })) {
        // Dropping the newest question and replacing it with a canned one makes
        // the model answer something nobody asked. Keep that turn, trimmed, even
        // though it is what pushed the window over.
        match stage1.iter().rev().find(|m| matches!(m, Msg::User { .. })) {
            Some(Msg::User { content }) => {
                let mut content = content.clone();
                content.truncate_text(
                    budget.saturating_mul(3),
                    "truncated to fit the model context",
                );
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

/// Where to cut a conversation so the newest part fits in `keep_budget`.
///
/// The kept suffix must never start with a `tool` message, because an orphaned
/// tool result makes the provider reject the request, and it must contain the
/// newest user turn: summarising the question the admin just asked would make
/// the answer unrelated to the prompt.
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

    if let Some(last_user) = messages
        .iter()
        .rposition(|message| matches!(message, Msg::User { .. }))
    {
        split = split.min(last_user);
    }

    // A prefix without at least one user or assistant turn is not worth a
    // summarisation call; the caller falls back to plain trimming.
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

/// Renders the part of the conversation that is about to be replaced by a
/// summary. Role labels and tool identities stay so the summariser can tell
/// evidence from questions.
pub fn transcript(messages: &[Msg], max_chars: usize) -> String {
    let marker = "\n…[transcript truncated before summarising]";
    let marker_len = marker.chars().count();
    let mut out = String::new();
    let mut cut = false;
    for message in messages {
        let rendered = match message {
            Msg::System { content } => format!("[system]\n{content}\n"),
            Msg::User { content } => format!(
                "[user]\n{}\n",
                content.text().unwrap_or("[image attachment]")
            ),
            Msg::Assistant {
                content,
                tool_calls,
            } => {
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
            Msg::Tool {
                tool_call_id,
                content,
            } => format!("[tool result {tool_call_id}]\n{content}\n"),
        };
        // Reserve room for the marker so the cap still reads as a warning
        // rather than a silent cut.
        if !out.is_empty()
            && out.chars().count() + rendered.chars().count() + marker_len > max_chars
        {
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

pub fn truncate(text: &str, max_chars: usize, marker: &str) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push_str(marker);
    out
}


#[cfg(test)]
mod tests {
    use super::*;

    fn call(id: &str, argument_chars: usize) -> Msg {
        Msg::Assistant {
            content: None,
            tool_calls: vec![ToolCall {
                id: id.to_string(),
                kind: "function".to_string(),
                function: FunctionCall {
                    name: "list_deployments".to_string(),
                    arguments: "x".repeat(argument_chars),
                },
            }],
        }
    }

    fn tool(id: &str, chars: usize) -> Msg {
        Msg::Tool {
            tool_call_id: id.to_string(),
            content: "y".repeat(chars),
        }
    }

    /// Nine messages, so the bulky tool result near the start is older than the
    /// four most recent messages and therefore eligible for stage-one shrinking.
    fn long_conversation() -> Vec<Msg> {
        vec![
            Msg::user("first"),
            call("a", 20),
            tool("a", 5_000),
            Msg::user("second"),
            call("b", 20),
            tool("b", 100),
            Msg::user("third"),
            call("c", 20),
            tool("c", 100),
        ]
    }

    #[test]
    fn keeps_a_conversation_that_fits() {
        let messages = vec![
            Msg::user("hello"),
            call("a", 20),
            tool("a", 200),
            Msg::user("again"),
        ];

        let compaction = compact(messages, 100_000);
        assert_eq!(compaction.dropped, 0);
        assert_eq!(compaction.shrunk, 0);
        assert_eq!(compaction.messages.len(), 4);
    }

    #[test]
    fn shrinks_old_tool_output_before_dropping_turns() {
        let compaction = compact(long_conversation(), 800);
        assert_eq!(compaction.shrunk, 1);
        assert_eq!(compaction.dropped, 0);
        assert_eq!(compaction.messages.len(), 9);

        let shrunk = match &compaction.messages[2] {
            Msg::Tool { content, .. } => content,
            other => panic!("expected a tool message, got {other:?}"),
        };
        assert!(shrunk.len() < 700, "tool output was not shrunk");
        assert!(shrunk.contains("older tool output truncated"));
        assert!(shrunk.contains("kept 600 of 5000 characters (1 line)"));
    }

    #[test]
    fn truncation_marker_names_original_size_and_lines() {
        let marker = truncation_marker(&"line\n".repeat(100), 600, "older tool output truncated");
        assert!(marker.contains("kept 600 of 500 characters (100 lines)"));

        let single = truncation_marker("one line", 4, "trimmed");
        assert!(single.contains("(1 line)"));
    }

    #[test]
    fn drops_the_oldest_turns_and_says_so() {
        let compaction = compact(long_conversation(), 100);
        assert!(compaction.dropped > 0);
        match &compaction.messages[0] {
            Msg::System { content } => assert!(content.contains("earlier message")),
            other => panic!("expected the trimming notice first, got {other:?}"),
        }
        assert!(compaction.messages.iter().any(|m| matches!(m, Msg::User { .. })));
    }

    #[test]
    fn never_leaves_an_orphaned_tool_result() {
        // The assistant message does not fit but its tool result does, which is
        // exactly the shape that would otherwise start the window with `tool`.
        let messages = vec![Msg::user("question"), call("a", 10_000), tool("a", 1_000)];

        let compaction = compact(messages, 1_000);
        assert!(
            !matches!(compaction.messages.first(), Some(Msg::Tool { .. })),
            "a window must never begin with a tool result"
        );
        assert!(compaction
            .messages
            .iter()
            .all(|m| !matches!(m, Msg::Tool { .. })));
        assert!(matches!(compaction.messages[0], Msg::System { .. }));
    }

    #[test]
    fn trims_a_single_oversized_user_turn() {
        let compaction = compact(vec![Msg::user("z".repeat(10_000))], 1_000);
        let content = match &compaction.messages[0] {
            Msg::User { content } => content.text().unwrap_or_default(),
            other => panic!("expected a user message, got {other:?}"),
        };
        assert!(content.chars().count() < 3_200);
        assert!(content.contains("truncated to fit"));
    }

    #[test]
    fn keeps_the_newest_question_instead_of_inventing_one() {
        // The last message is the assistant's, so the walk backwards keeps it and
        // then rejects the oversized question before it. The question is what the
        // model has to answer, so it is trimmed and kept, not swapped for a
        // canned "continue" turn.
        let question = format!("what broke in {}", "z".repeat(10_000));
        let messages = vec![
            Msg::user("earlier"),
            Msg::user(&question),
            Msg::Assistant {
                content: Some("ok".to_string()),
                tool_calls: Vec::new(),
            },
        ];

        let compaction = compact(messages, 1_000);
        assert!(compaction.dropped > 0);
        let kept: Vec<&Msg> = compaction
            .messages
            .iter()
            .filter(|m| matches!(m, Msg::User { .. }))
            .collect();
        assert_eq!(kept.len(), 1, "the real question must survive");
        let content = match kept[0] {
            Msg::User { content } => content.text().unwrap_or_default(),
            other => panic!("expected a user message, got {other:?}"),
        };
        assert!(content.starts_with("what broke in"));
        assert!(content.contains("truncated to fit"));
    }

    #[test]
    fn input_budget_never_goes_negative() {
        assert_eq!(input_budget(1_000, 500, 500, 500), 0);
        assert_eq!(input_budget(1_000_000, 4_096, 2_048, 5_000), 988_856);
    }

    #[test]
    fn summary_split_keeps_the_newest_user_turn_and_no_orphaned_tool_result() {
        let messages = long_conversation();
        let split = split_for_summary(&messages, 400);

        assert!(split > 0 && split < messages.len());
        assert!(
            !matches!(messages[split], Msg::Tool { .. }),
            "the kept suffix must not begin with a tool result"
        );
        let last_user = messages
            .iter()
            .rposition(|message| matches!(message, Msg::User { .. }))
            .expect("conversation has a user turn");
        assert!(split <= last_user, "the newest user turn must stay");
    }

    #[test]
    fn summary_split_declines_a_conversation_it_cannot_peel() {
        // One oversized user turn: there is no older material to summarise, so
        // the caller must fall back to trimming instead of paying for a call.
        assert_eq!(
            split_for_summary(&vec![Msg::user("z".repeat(10_000))], 100),
            0
        );
        assert_eq!(split_for_summary(&vec![], 100), 0);
    }

    #[test]
    fn transcript_labels_roles_and_tool_evidence() {
        let rendered = transcript(&long_conversation(), 10_000);

        assert!(rendered.starts_with("[user]\nfirst"));
        assert!(rendered.contains("[tool call list_deployments"));
        assert!(rendered.contains("[tool result a]"));

        let capped = transcript(&long_conversation(), 120);
        assert!(capped.chars().count() <= 160);
        assert!(capped.contains("transcript truncated before summarising"));
    }
}
