use std::env;

use serde::Deserialize;

/// The credential a run talks to. The Control Plane may send one per request
/// when an admin configured a provider in the console; otherwise the agent
/// falls back to the provider from its own environment.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub base_url: String,
    pub api_key: String,
}

/// Everything the agent needs is deployment configuration. The Control Plane
/// still owns auth and writes, but the read-only tools run here so a
/// `platform_overview` answer does not cross back into the Node process.
pub struct Config {
    pub provider_base_url: String,
    pub provider_api_key: String,
    pub default_model: String,
    /// Default thinking policy when the request does not choose one. Admin
    /// questions are status lookups; the upstream default (thinking enabled)
    /// spends seconds before the first visible token.
    pub thinking: String,
    pub tool_endpoint: String,
    pub internal_secret: String,
    pub max_steps: usize,
    pub max_output_tokens: usize,
    pub reserve_tokens: usize,
    pub provider_overhead_tokens: usize,
    pub max_tool_result_chars: usize,
    pub run_timeout_ms: u64,
    pub request_timeout_ms: u64,
    pub include_usage: bool,
    pub listen: String,
    /// Read-only platform data for tools that run in this process. Missing means
    /// those tools fall back to the Control Plane endpoint.
    pub database_url: Option<String>,
    pub redis_url: Option<String>,
}

fn var(name: &str, default: Option<&str>) -> String {
    match env::var(name) {
        Ok(value) if !value.trim().is_empty() => value,
        _ => match default {
            Some(value) => value.to_string(),
            None => {
                eprintln!("missing required environment variable {name}");
                std::process::exit(1);
            }
        },
    }
}

fn optional(name: &str) -> Option<String> {
    match env::var(name) {
        Ok(value) if !value.trim().is_empty() => Some(value),
        _ => None,
    }
}

fn number<T: std::str::FromStr>(name: &str, default: T) -> T {    match env::var(name) {
        Ok(value) if !value.trim().is_empty() => value.trim().parse().unwrap_or_else(|_| {
            eprintln!("{name} is not a valid number; using the default");
            default
        }),
        _ => default,
    }
}

impl Config {
    /// The deployment provider, used when a request does not carry one.
    pub fn provider(&self) -> Provider {
        Provider {
            base_url: self.provider_base_url.clone(),
            api_key: self.provider_api_key.clone(),
        }
    }

    pub fn from_env() -> Self {
        let base = var("ASSISTANT_PROVIDER_BASE_URL", None);
        Self {
            provider_base_url: base.trim_end_matches('/').to_string(),
            provider_api_key: var("ASSISTANT_PROVIDER_API_KEY", None),
            default_model: var("ASSISTANT_MODEL", None),
            thinking: var("ASSISTANT_THINKING", Some("none")),
            tool_endpoint: var("ASSISTANT_TOOL_ENDPOINT", Some("http://control-plane:3000/api/internal/assistant/tool")),
            internal_secret: var("ASSISTANT_INTERNAL_SECRET", None),
            max_steps: number("ASSISTANT_MAX_STEPS", 8),
            max_output_tokens: number("ASSISTANT_MAX_OUTPUT_TOKENS", 4096),
            reserve_tokens: number("ASSISTANT_RESERVE_TOKENS", 2048),
            // 9router prepends its own system prompt before forwarding upstream.
            // Measured at ~4.5k tokens, so the budget has to account for it or a
            // "fits" decision would overflow the real upstream context.
            provider_overhead_tokens: number("ASSISTANT_PROVIDER_OVERHEAD_TOKENS", 5000),
            max_tool_result_chars: number("ASSISTANT_MAX_TOOL_RESULT_CHARS", 12_000),
            run_timeout_ms: number("ASSISTANT_RUN_TIMEOUT_MS", 180_000),
            // Strictly above the run timeout, so a provider stream is always
            // stopped by the run's own deadline and reported as `run_timeout`
            // instead of dying as a transport error first.
            request_timeout_ms: number("ASSISTANT_REQUEST_TIMEOUT_MS", 195_000),
            include_usage: number::<u8>("ASSISTANT_INCLUDE_USAGE", 1) == 1,
            listen: var("ASSISTANT_LISTEN", Some("0.0.0.0:8082")),
            database_url: optional("DATABASE_URL"),
            redis_url: optional("REDIS_URL"),
        }
    }
}
