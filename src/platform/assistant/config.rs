use laravel::prelude::*;
use std::time::Duration;

/// The credential a run talks to. A database row wins; the deployment
/// environment is only the fallback before the first provider is imported.
#[derive(Clone, Debug)]
pub struct Provider {
    pub id: Option<String>,
    pub label: String,
    pub base_url: String,
    pub api_key: String,
    pub default_model: Option<String>,
}

/// Deployment-time configuration. Provider keys normally live in the database,
/// so rotating one never needs a redeploy.
#[derive(Clone, Debug)]
pub struct AssistantConfig {
    pub enabled: bool,
    pub daily_token_budget: i64,
    pub max_steps: usize,
    pub max_output_tokens: usize,
    pub reserve_tokens: usize,
    pub provider_overhead_tokens: usize,
    pub max_tool_result_chars: usize,
    pub run_timeout: Duration,
    pub thinking: String,
}

fn text(name: &str) -> Option<String> {
    let value = std::env::var(name).ok()?;
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

fn flag(name: &str, fallback: bool) -> bool {
    match text(name) {
        Some(value) => !matches!(value.to_ascii_lowercase().as_str(), "0" | "false" | "off" | "no"),
        None => fallback,
    }
}

fn number(name: &str, fallback: i64) -> i64 {
    text(name)
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(fallback)
}

#[must_use]
pub fn config() -> AssistantConfig {
    AssistantConfig {
        enabled: flag("ADMIN_ASSISTANT_ENABLED", false),
        daily_token_budget: number("ADMIN_ASSISTANT_DAILY_TOKEN_BUDGET", 300_000),
        max_steps: number("ADMIN_ASSISTANT_MAX_STEPS", 8).clamp(1, 16) as usize,
        max_output_tokens: number("ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS", 4_096) as usize,
        reserve_tokens: number("ADMIN_ASSISTANT_RESERVE_TOKENS", 2_048) as usize,
        provider_overhead_tokens: number("ADMIN_ASSISTANT_PROVIDER_OVERHEAD_TOKENS", 5_000) as usize,
        max_tool_result_chars: number("ADMIN_ASSISTANT_MAX_TOOL_RESULT_CHARS", 12_000) as usize,
        run_timeout: Duration::from_millis(number("ADMIN_ASSISTANT_RUN_TIMEOUT_MS", 180_000) as u64),
        thinking: text("ADMIN_ASSISTANT_THINKING").unwrap_or_else(|| "none".to_owned()),
    }
}

/// Fails closed: a half-configured assistant must not start a stream and then
/// surprise the admin halfway through it.
pub fn require_enabled(config: &AssistantConfig) -> laravel::Result<()> {
    if !config.enabled {
        return Err(laravel::abort_with(
            StatusCode::SERVICE_UNAVAILABLE,
            "The Console Assistant is not enabled on this deployment.",
        ));
    }
    Ok(())
}

/// The provider configured through the environment, used only before an admin
/// imports or adds a provider. Returns `None` when the deployment has none.
#[must_use]
pub fn deployment_provider(model: Option<&str>) -> Option<Provider> {
    let base_url = text("ADMIN_ASSISTANT_PROVIDER_BASE_URL")?;
    let api_key = text("ADMIN_ASSISTANT_PROVIDER_API_KEY")?;
    Some(Provider {
        id: None,
        label: "Deployment default".to_owned(),
        base_url: base_url.trim_end_matches('/').to_owned(),
        api_key,
        default_model: model.map(str::to_owned).or_else(|| text("ADMIN_ASSISTANT_MODEL")),
    })
}

/// The model a run uses when the request does not choose one.
#[must_use]
pub fn deployment_model() -> Option<String> {
    text("ADMIN_ASSISTANT_MODEL")
}
