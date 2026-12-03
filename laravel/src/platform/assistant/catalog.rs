use laravel::http::client;
use serde::{Deserialize, Serialize};

use crate::platform::assistant::config::Provider;

/// The provider's own answer to "how much context does this model have". The
/// gateway publishes it on `/models`, so the budget follows the model instead of
/// a hard-coded table that goes stale the next time a model is swapped.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub context_window: usize,
    pub max_output_tokens: usize,
    pub tools: bool,
    pub chat: bool,
    pub vision: bool,
    pub reasoning: bool,
    pub can_disable_thinking: bool,
    pub thinking_levels: Vec<String>,
}

impl ModelInfo {
    #[must_use]
    pub fn fallback(id: &str) -> Self {
        Self {
            id: id.to_owned(),
            context_window: 128_000,
            max_output_tokens: 8_192,
            tools: true,
            chat: true,
            vision: false,
            // Unknown capability: let the gateway decide what to do with an
            // explicit thinking policy rather than silently using its default.
            reasoning: true,
            can_disable_thinking: true,
            thinking_levels: Vec::new(),
        }
    }

    /// How much of the window may be spent on everything that is not the
    /// completion. `max_output` is what this run may generate, `reserve`
    /// absorbs estimator error, and `overhead` is the prompt the gateway
    /// inserts itself.
    #[must_use]
    pub fn input_budget(&self, max_output: usize, reserve: usize, overhead: usize) -> usize {
        self.context_window.saturating_sub(max_output + reserve + overhead)
    }
}

#[derive(Deserialize)]
struct Catalog {
    #[serde(default)]
    data: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    id: String,
    #[serde(default)]
    context_length: Option<usize>,
    #[serde(default)]
    max_completion_tokens: Option<usize>,
    #[serde(default)]
    capabilities: Option<Capabilities>,
    #[serde(default)]
    thinking_levels: Vec<String>,
    #[serde(default)]
    tags: Option<String>,
    #[serde(default)]
    supported_endpoint_types: Vec<String>,
}

#[derive(Deserialize)]
struct Capabilities {
    #[serde(default = "default_true")]
    tools: bool,
    #[serde(default)]
    vision: bool,
    #[serde(default = "default_true")]
    reasoning: bool,
    #[serde(default = "default_true")]
    thinking_can_disable: bool,
}

fn default_true() -> bool {
    true
}

/// Endpoint families that accept a chat completion request. Half of a gateway
/// catalog is image, video or embedding models that cannot answer a prompt, so
/// the picker must not offer them.
const CHAT_ENDPOINTS: [&str; 6] = [
    "openai",
    "openai-response",
    "gemini",
    "anthropic",
    "anthropic-compatible",
    "system-one",
];

fn can_chat(entry: &Entry) -> bool {
    if !entry.supported_endpoint_types.is_empty() {
        return entry
            .supported_endpoint_types
            .iter()
            .any(|kind| CHAT_ENDPOINTS.contains(&kind.as_str()));
    }

    match entry.tags.as_deref() {
        Some(tags) => {
            let tags = tags.to_ascii_lowercase();
            tags.split(',')
                .map(str::trim)
                .any(|tag| tag == "text" || tag == "audio")
        }
        None => true,
    }
}

fn to_model_info(entry: Entry) -> ModelInfo {
    let chat = can_chat(&entry);
    let capabilities = entry.capabilities;
    ModelInfo {
        id: entry.id,
        context_window: entry.context_length.unwrap_or(128_000),
        max_output_tokens: entry.max_completion_tokens.unwrap_or(8_192),
        tools: capabilities.as_ref().is_none_or(|cap| cap.tools),
        chat,
        vision: capabilities.as_ref().is_some_and(|cap| cap.vision),
        reasoning: capabilities.as_ref().is_none_or(|cap| cap.reasoning),
        can_disable_thinking: capabilities.as_ref().is_none_or(|cap| cap.thinking_can_disable),
        thinking_levels: entry.thinking_levels,
    }
}

/// Loads the provider catalog. A provider that does not implement `/models`
/// still works: the caller gets an empty list and runs with a 128k fallback.
pub async fn list(provider: &Provider) -> Vec<ModelInfo> {
    let response = client::get(format!("{}/models", provider.base_url))
        .token(&provider.api_key)
        .timeout(std::time::Duration::from_secs(20))
        .await;

    let Ok(response) = response else {
        return Vec::new();
    };
    if !response.successful() {
        return Vec::new();
    }

    let Ok(catalog) = response.json::<Catalog>() else {
        return Vec::new();
    };

    let mut entries: Vec<ModelInfo> = catalog.data.into_iter().map(to_model_info).collect();
    entries.sort_by(|left, right| left.id.cmp(&right.id));
    entries
}

/// Finds one model in a catalog, falling back to a 128k window when the provider
/// does not publish it.
#[must_use]
pub fn resolve(entries: &[ModelInfo], model: &str) -> ModelInfo {
    entries
        .iter()
        .find(|entry| entry.id == model)
        .cloned()
        .unwrap_or_else(|| ModelInfo::fallback(model))
}
