use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::watch;

use crate::catalog::{ModelInfo, SharedCatalog};
use crate::config::{Config, Provider};
use crate::context::{self, estimate, input_budget, Msg};
use crate::db::Database;
use crate::local_tools;
use crate::openai;
use crate::tools;

/// Below this many tokens of room for the conversation, a step cannot produce a
/// useful answer. The caller reports `context_too_small` instead of sending it.
const MIN_INPUT_BUDGET: usize = 1_024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    #[serde(default)]
    pub run_id: String,
    #[serde(default)]
    pub admin_user_id: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub system: String,
    #[serde(default)]
    pub messages: Vec<Msg>,
    #[serde(default)]
    pub tools: Value,
    /// "none" disables thinking; low/medium/high request it. Missing uses the
    /// agent default, which is "none" in production.
    #[serde(default)]
    pub thinking: Option<String>,
    #[serde(default)]
    pub max_steps: Option<usize>,
    #[serde(default)]
    pub max_output_tokens: Option<usize>,
    /// Provider configured in the Admin Console. Missing means the deployment
    /// environment, which keeps the key out of every request when it is static.
    #[serde(default)]
    pub provider: Option<Provider>,
}

#[derive(Debug, Clone, Serialize)]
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
        input: Value,
    },
    ToolResult {
        id: String,
        ok: bool,
        ms: u64,
        /// The exact text the model read, so the Control Plane can persist it and
        /// replay the transcript on a later turn without a second lookup.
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
        /// Summed decode window across every step of the run.
        decode_ms: u64,
    },
    Error {
        code: String,
        message: String,
    },
}

pub async fn execute(
    config: Arc<Config>,
    client: reqwest::Client,
    catalog: SharedCatalog,
    db: Option<Arc<Database>>,
    request: RunRequest,
    tx: UnboundedSender<Event>,
    mut cancel: watch::Receiver<bool>,
) {
    let outcome = tokio::select! {
        // The caller dropped the response: the admin pressed Stop, closed the
        // tab, or the proxy went away. Dropping the run future also drops the
        // provider stream, so the loop stops instead of paying for the rest of
        // an answer nobody will read.
        _ = cancel.changed() => return,
        outcome = tokio::time::timeout(
            Duration::from_millis(config.run_timeout_ms),
            run(&config, &client, &catalog, db, request, &tx),
        ) => outcome,
    };

    match outcome {
        Ok(()) => {}
        Err(_) => {
            let _ = tx.send(Event::Error {
                code: "run_timeout".to_string(),
                message: "The assistant took too long and the run was stopped.".to_string(),
            });
        }
    }
}

/// Handoff prompt for the compaction call. It asks for the facts a later step
/// cannot re-derive cheaply, and explicitly forbids inventing data, because a
/// summary that hallucinates IDs is worse than a trimmed transcript.
const COMPACT_PROMPT: &str = "You are performing a CONTEXT CHECKPOINT COMPACTION. \
Write a handoff summary for another assistant that will continue this conversation \
with a Platform Admin. Include: the questions asked and the answers already \
established; concrete evidence from tool results that answers depend on (names, \
ids, statuses, counts, timestamps); decisions and constraints; and what is still \
open. Keep it factual and compact. Never invent values that are not in the \
transcript; if the transcript is cut off, say which part is missing.";

const SUMMARY_MAX_OUTPUT: usize = 1_200;

/// Turns the requested policy into the value the provider should receive.
/// `None` means "omit the field" so a non-reasoning model is not sent a
/// parameter it may reject.
fn resolve_thinking(requested: &str, info: &ModelInfo) -> Option<String> {
    let value = requested.trim().to_ascii_lowercase();
    if value.is_empty() || value == "auto" || !info.reasoning {
        return None;
    }

    if value == "none" {
        if info.thinking_can_disable {
            return Some("none".to_string());
        }
        // The model reasons unconditionally; request its cheapest supported
        // level instead of silently falling back to the provider default.
        return Some(
            info.thinking_levels
                .iter()
                .find(|level| level.as_str() != "none")
                .cloned()
                .unwrap_or_else(|| "low".to_string()),
        );
    }

    if !info.thinking_levels.is_empty()
        && !info
            .thinking_levels
            .iter()
            .any(|level| level.as_str() == value.as_str())
    {
        return Some(
            info.thinking_levels
                .iter()
                .find(|level| level.as_str() == "medium")
                .or_else(|| {
                    info.thinking_levels
                        .iter()
                        .find(|level| level.as_str() != "none")
                })
                .cloned()
                .unwrap_or_else(|| "medium".to_string()),
        );
    }

    Some(value)
}

/// Keeps the conversation inside the model window without silently deleting the
/// evidence it holds. When the transcript is too large, the older turns are
/// replaced by a model-written checkpoint summary; plain trimming is only the
/// fallback for when that summarisation call fails.
async fn compact_for_window(
    messages: Vec<Msg>,
    budget: usize,
    client: &reqwest::Client,
    config: &Config,
    provider: &Provider,
    model: &str,
) -> (Vec<Msg>, usize, usize) {
    if messages.iter().map(Msg::tokens).sum::<usize>() <= budget {
        return (messages, 0, 0);
    }

    // Leave roughly 40% of the budget for the summary itself and the newest
    // turns, which are the part the next request must not lose.
    let split = context::split_for_summary(&messages, budget.saturating_mul(6) / 10);
    if split > 0 {
        // The summariser has the same window as the model, so give it as much
        // of the dropped prefix as is worth paying for: 3 chars per token is
        // conservative against `estimate`, capped so one enormous transcript
        // cannot turn a compaction into a full-price request.
        let transcript = context::transcript(
            &messages[..split],
            budget.saturating_mul(3).clamp(4_000, 200_000),
        );
        if let Some(summary) = summarise(client, config, provider, model, &transcript).await {
            let mut kept: Vec<Msg> = Vec::with_capacity(messages.len() - split + 1);
            kept.push(Msg::System {
                content: format!(
                    "The {} oldest message(s) of this conversation were compacted into the \
                     checkpoint below to fit the model window. Treat it as evidence gathered \
                     earlier; if the answer depends on data newer than the checkpoint, re-run \
                     the tool.\n\n{summary}",
                    split
                ),
            });
            kept.extend_from_slice(&messages[split..]);

            // The summary has its own size; enforce the window again so the
            // request itself can never be rejected for length.
            let squeezed = context::compact(kept, budget);
            let dropped = split + squeezed.dropped;
            eprintln!(
                "assistant compact summarised={split} dropped={} shrunk={}",
                squeezed.dropped, squeezed.shrunk
            );
            return (squeezed.messages, dropped, squeezed.shrunk);
        }
    }

    let compaction = context::compact(messages, budget);
    (compaction.messages, compaction.dropped, compaction.shrunk)
}

async fn summarise(
    client: &reqwest::Client,
    config: &Config,
    provider: &Provider,
    model: &str,
    transcript: &str,
) -> Option<String> {
    let tools = serde_json::json!([]);
    let result = openai::stream_chat(
        client,
        config,
        provider,
        model,
        COMPACT_PROMPT,
        &tools,
        &[Msg::user(transcript)],
        SUMMARY_MAX_OUTPUT,
        // A summary does not need reasoning tokens; the provider default is
        // cheaper than requesting a level the gateway may reject.
        None,
        |_| {},
        |_| {},
    )
    .await;

    match result {
        Ok(turn) => {
            let summary = turn.content.trim();
            (!summary.is_empty()).then(|| summary.to_string())
        }
        Err(error) => {
            eprintln!(
                "assistant compact summary failed: {} {}",
                error.code, error.message
            );
            None
        }
    }
}

async fn run(
    config: &Config,
    client: &reqwest::Client,
    catalog: &SharedCatalog,
    db: Option<Arc<Database>>,
    request: RunRequest,
    tx: &UnboundedSender<Event>,
) {
    let model = request
        .model
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| config.default_model.clone());
    let provider = request
        .provider
        .clone()
        .unwrap_or_else(|| config.provider());

    let info = catalog.resolve(client, &provider, &model).await;
    let thinking = resolve_thinking(
        request.thinking.as_deref().unwrap_or(&config.thinking),
        &info,
    );
    let max_steps = request.max_steps.unwrap_or(config.max_steps).clamp(1, 16);
    let max_output = request
        .max_output_tokens
        .unwrap_or(config.max_output_tokens)
        .min(info.max_output)
        .max(256);

    let fixed = estimate(&request.system) + estimate(&request.tools.to_string());
    // The first step has to start from the configured floor because the gateway
    // prompt is invisible until the provider reports usage. After that, the
    // measured value replaces it instead of being masked by the floor.
    let mut budget_overhead = config.provider_overhead_tokens;
    let mut reported_overhead = budget_overhead;
    let mut messages = request.messages;
    let mut steps = 0usize;
    let mut total_prompt = 0usize;
    let mut total_completion = 0usize;
    let mut total_decode_ms = 0u64;

    loop {
        if steps >= max_steps {
            // Codex ends a turn semantically, but a chat that just stops looks
            // like a failure. Say plainly that the budget, not the question,
            // ended the answer so the admin knows to narrow it.
            let _ = tx.send(Event::Text {
                delta: format!(
                    "\n\nI stopped after this run reached its {max_steps}-step limit, so the \
                     answer may be incomplete. Ask a narrower question to finish it."
                ),
            });
            let _ = tx.send(Event::Done {
                reason: "max_steps".to_string(),
                prompt: total_prompt,
                completion: total_completion,
                steps,
                decode_ms: total_decode_ms,
            });
            return;
        }
        steps += 1;

        let budget = input_budget(
            info.context_window,
            max_output,
            config.reserve_tokens,
            budget_overhead,
        )
        .saturating_sub(fixed);
        if budget < MIN_INPUT_BUDGET {
            // Sending anyway would either be rejected by the provider or silently
            // truncated by it; say what is wrong and which lever fixes it.
            let _ = tx.send(Event::Error {
                code: "context_too_small".to_string(),
                message: format!(
                    "This model has a {}-token context window, but the system prompt and tool \
                     definitions already need about {fixed} tokens, leaving no room for a \
                     useful answer. Switch to a model with a larger context window.",
                    info.context_window
                ),
            });
            return;
        }
        let (next, dropped, shrunk) =
            compact_for_window(messages, budget, client, config, &provider, &model).await;
        if dropped > 0 || shrunk > 0 {
            let _ = tx.send(Event::Compacted { dropped, shrunk });
        }
        messages = next;

        let sent_estimate = fixed + messages.iter().map(Msg::tokens).sum::<usize>();
        let _ = tx.send(Event::Step { step: steps });

        let mut text = String::new();
        let turn = {
            let reasoning_sink = tx.clone();
            let text_sink = tx.clone();
            let result = openai::stream_chat(
                client,
                config,
                &provider,
                &model,
                &request.system,
                &request.tools,
                &messages,
                max_output,
                thinking.as_deref(),
                move |delta| {
                    let _ = reasoning_sink.send(Event::Reasoning {
                        delta: delta.to_string(),
                    });
                },
                move |delta| {
                    let _ = text_sink.send(Event::Text {
                        delta: delta.to_string(),
                    });
                },
            )
            .await;
            match result {
                Ok(turn) => turn,
                Err(error) => {
                    let _ = tx.send(Event::Error {
                        code: error.code.to_string(),
                        message: error.message,
                    });
                    return;
                }
            }
        };
        text.push_str(&turn.content);
        total_prompt += turn.prompt_tokens;
        total_completion += turn.completion_tokens;
        total_decode_ms += turn.decode_ms;

        if turn.content.is_empty() && turn.tool_calls.is_empty() {
            let _ = tx.send(Event::Error {
                code: "empty_response".to_string(),
                message: "The model returned an empty response. Try again or switch models."
                    .to_string(),
            });
            return;
        }

        // Calibrate against what the provider actually charged. The gateway's own
        // system prompt is invisible to us, so the difference between the real
        // prompt size and our estimate is exactly the budget we must leave aside.
        if turn.saw_usage {
            let measured = turn.prompt_tokens.saturating_sub(sent_estimate);
            if measured > 0 {
                budget_overhead = measured;
                reported_overhead = measured;
            }
        }

        messages.push(Msg::Assistant {
            content: if turn.content.is_empty() {
                None
            } else {
                Some(turn.content.clone())
            },
            tool_calls: turn.tool_calls.clone(),
        });

        for call in &turn.tool_calls {
            // Never run a tool on arguments the model did not actually produce.
            // A truncated or malformed fragment used to become `{}`, which made
            // every optional argument take its default and run a real query.
            let parsed = serde_json::from_str::<Value>(&call.function.arguments);
            let input = match parsed {
                Ok(Value::Object(map)) => Value::Object(map),
                _ => {
                    let message = format!(
                        "The model sent arguments for {} that are not a JSON object, so the tool \
                         was not run.",
                        call.function.name
                    );
                    let _ = tx.send(Event::ToolCall {
                        id: call.id.clone(),
                        name: call.function.name.clone(),
                        input: serde_json::json!({}),
                    });
                    let output = serde_json::json!({
                        "error": "invalid_tool_arguments",
                        "message": message,
                    })
                    .to_string();
                    let _ = tx.send(Event::ToolResult {
                        id: call.id.clone(),
                        ok: false,
                        ms: 0,
                        output: output.clone(),
                        truncated: false,
                        summary: None,
                        href: None,
                        error: Some(message),
                    });
                    messages.push(Msg::Tool {
                        tool_call_id: call.id.clone(),
                        content: output,
                    });
                    continue;
                }
            };

            // Announce the call before deciding whether it is allowed. The UI
            // rejects a result whose call was never announced, and a model that
            // asked for a tool we do not have still made that call.
            let _ = tx.send(Event::ToolCall {
                id: call.id.clone(),
                name: call.function.name.clone(),
                input: input.clone(),
            });

            if !request
                .tools
                .as_array()
                .map(|tools| {
                    tools.iter().any(|tool| {
                        tool.get("function")
                            .and_then(|function| function.get("name"))
                            .and_then(Value::as_str)
                            == Some(call.function.name.as_str())
                    })
                })
                .unwrap_or(false)
            {
                let message = format!("The model asked for an unknown tool: {}", call.function.name);
                let _ = tx.send(Event::ToolResult {
                    id: call.id.clone(),
                    ok: false,
                    ms: 0,
                    output: serde_json::json!({ "error": message }).to_string(),
                    truncated: false,
                    summary: None,
                    href: None,
                    error: Some(message.clone()),
                });
                messages.push(Msg::Tool {
                    tool_call_id: call.id.clone(),
                    content: serde_json::json!({ "error": message }).to_string(),
                });
                continue;
            }

            let started = Instant::now();
            // Every read-only tool runs in this process against PostgreSQL. A
            // local failure falls back to the signed Control Plane endpoint
            // rather than breaking the answer the admin is waiting for.
            let local = match db.as_ref() {
                Some(database) => match database.get().await {
                    Ok(db) => {
                        local_tools::execute(
                            &db,
                            config.redis_url.as_deref(),
                            config.max_tool_result_chars,
                            &call.function.name,
                            &input,
                            &request.admin_user_id,
                        )
                        .await
                    }
                    Err(error) => {
                        eprintln!(
                            "assistant database unavailable for {}: {error}",
                            call.function.name
                        );
                        None
                    }
                },
                None => None,
            };
            let outcome = match local {
                // A definitive answer (invalid input, unknown target) is final:
                // asking the Control Plane again would only repeat the rejection.
                Some(local) if local.ok || local.definitive => local,
                Some(local) => {
                    eprintln!(
                        "{} failed in Rust, falling back to the Control Plane: {:?}",
                        call.function.name, local.error
                    );
                    tools::call(
                        client,
                        config,
                        &request.run_id,
                        &request.admin_user_id,
                        &call.function.name,
                        &input,
                    )
                    .await
                }
                None => {
                    tools::call(
                        client,
                        config,
                        &request.run_id,
                        &request.admin_user_id,
                        &call.function.name,
                        &input,
                    )
                    .await
                }
            };

            let _ = tx.send(Event::ToolResult {
                id: call.id.clone(),
                ok: outcome.ok,
                ms: started.elapsed().as_millis() as u64,
                output: outcome.content.clone(),
                truncated: outcome.truncated,
                summary: outcome.summary.clone(),
                href: outcome.href.clone(),
                error: outcome.error.clone(),
            });

            messages.push(Msg::Tool {
                tool_call_id: call.id.clone(),
                content: outcome.content,
            });
        }

        let _ = tx.send(Event::Context {
            window: info.context_window,
            prompt: turn.prompt_tokens,
            completion: turn.completion_tokens,
            dropped,
            overhead: reported_overhead,
            estimated: !turn.saw_usage,
            reasoning: turn.reasoning_tokens,
            cached: turn.cached_tokens,
        });

        if turn.tool_calls.is_empty() {
            let reason = match turn.finish_reason.as_str() {
                "length" => "length",
                "content_filter" => "content_filter",
                _ => "stop",
            };
            let _ = tx.send(Event::Done {
                reason: reason.to_string(),
                prompt: total_prompt,
                completion: total_completion,
                steps,
                decode_ms: total_decode_ms,
            });
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model(reasoning: bool, can_disable: bool, levels: &[&str]) -> ModelInfo {
        ModelInfo {
            id: "test/model".to_string(),
            context_window: 1_000_000,
            max_output: 384_000,
            tools: true,
            chat: true,
            vision: false,
            reasoning,
            thinking_can_disable: can_disable,
            thinking_levels: levels.iter().map(|level| level.to_string()).collect(),
        }
    }

    #[test]
    fn disables_thinking_when_the_model_allows_it() {
        let info = model(true, true, &["none", "low", "medium", "high"]);

        assert_eq!(resolve_thinking("none", &info), Some("none".to_string()));
        assert_eq!(resolve_thinking("low", &info), Some("low".to_string()));
    }

    #[test]
    fn clamps_none_to_the_cheapest_level_when_it_cannot_be_disabled() {
        let info = model(true, false, &["low", "high"]);

        assert_eq!(resolve_thinking("none", &info), Some("low".to_string()));
    }

    #[test]
    fn does_not_send_a_thinking_field_to_a_non_reasoning_model() {
        let info = model(false, true, &[]);

        assert_eq!(resolve_thinking("none", &info), None);
        assert_eq!(resolve_thinking("medium", &info), None);
    }

    #[test]
    fn auto_and_empty_let_the_provider_decide() {
        let info = model(true, true, &["none", "low", "high"]);

        assert_eq!(resolve_thinking("auto", &info), None);
        assert_eq!(resolve_thinking("  ", &info), None);
    }

    #[test]
    fn clamps_an_unknown_level_to_a_supported_one() {
        let info = model(true, true, &["low", "medium", "high"]);

        assert_eq!(resolve_thinking("max", &info), Some("medium".to_string()));
    }
}
