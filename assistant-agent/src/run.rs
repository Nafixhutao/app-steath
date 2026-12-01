use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::watch;

use crate::catalog::{ModelInfo, SharedCatalog};
use crate::config::{Config, Provider};
use crate::context::{self, estimate, input_budget, Msg};
use crate::local_tools;
use crate::openai;
use crate::tools;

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
    db: Option<Arc<tokio_postgres::Client>>,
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

async fn run(
    config: &Config,
    client: &reqwest::Client,
    catalog: &SharedCatalog,
    db: Option<Arc<tokio_postgres::Client>>,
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

        let budget =
            input_budget(info.context_window, max_output, config.reserve_tokens, budget_overhead)
                .saturating_sub(fixed)
                .max(1_024);
        let compaction = context::compact(messages, budget);
        if compaction.dropped > 0 || compaction.shrunk > 0 {
            let _ = tx.send(Event::Compacted {
                dropped: compaction.dropped,
                shrunk: compaction.shrunk,
            });
        }
        messages = compaction.messages;
        let dropped = compaction.dropped;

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
            let input: Value = serde_json::from_str(&call.function.arguments)
                .unwrap_or_else(|_| Value::Object(Default::default()));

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
            let local = match db.as_deref() {
                Some(db) => {
                    local_tools::execute(
                        db,
                        config.redis_url.as_deref(),
                        config.max_tool_result_chars,
                        &call.function.name,
                        &input,
                        &request.admin_user_id,
                    )
                    .await
                }
                None => None,
            };
            let outcome = match local {
                Some(local) if local.ok => local,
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
