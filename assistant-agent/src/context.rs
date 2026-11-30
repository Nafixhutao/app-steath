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

    fn truncate_text(&mut self, chars: usize, suffix: &str) {
        if let UserContent::Text(text) = self {
            *text = truncate(text, chars, suffix);
        }
    }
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
pub fn input_budget(
    window: usize,
    max_output: usize,
    reserve: usize,
    overhead: usize,
) -> usize {
    let raw = window.saturating_sub(max_output + reserve + overhead);
    // Below a couple of thousand tokens there is nothing useful to send; the
    // caller surfaces the failure instead of shredding the conversation.
    raw.max(2_048)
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
                    stage1.push(Msg::Tool {
                        tool_call_id: tool_call_id.clone(),
                        content: truncate(content, 600, "\n…[older tool output truncated]"),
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
                "\n…[truncated to fit the model context]",
            );
        }
    }

    let dropped = stage1.len().saturating_sub(kept.len());
    if dropped > 0 && kept.iter().all(|m| !matches!(m, Msg::User { .. })) {
        kept.push(Msg::user(
            "Continue with the tools available; earlier context was trimmed.",
        ));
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
    fn input_budget_never_collapses_below_the_floor() {
        assert_eq!(input_budget(1_000, 500, 500, 500), 2_048);
        assert_eq!(input_budget(1_000_000, 4_096, 2_048, 5_000), 988_856);
    }
}
