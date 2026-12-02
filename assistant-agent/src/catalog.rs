use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tokio::sync::Mutex;

use crate::config::Provider;

/// The provider's `/models` endpoint can take seconds. A catalog older than this
/// is refreshed behind the request, never in front of the first token.
const FRESH_FOR: Duration = Duration::from_secs(300);

/// The provider's own answer to "how much context does this model have". The
/// gateway publishes it on /models, so the budget follows the model instead of a
/// hard-coded table that goes stale the next time a model is swapped.
#[derive(Clone, Debug)]
pub struct ModelInfo {
    pub id: String,
    pub context_window: usize,
    pub max_output: usize,
    pub tools: bool,
    /// The provider serves this model over a chat completion endpoint. Half of
    /// a gateway catalog is video, image or embedding models that cannot answer
    /// a prompt, so the picker must not offer them.
    pub chat: bool,
    pub vision: bool,
    pub reasoning: bool,
    pub thinking_can_disable: bool,
    pub thinking_levels: Vec<String>,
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
    /// Gateways publish this as a comma-separated string, e.g. "Text,Image".
    #[serde(default)]
    tags: Option<String>,
    #[serde(default)]
    supported_endpoint_types: Vec<String>,
}

#[derive(Deserialize)]
struct Capabilities {
    // The catalog is the provider's claim, not a guarantee. Absent fields are
    // treated optimistically because 9router strips thinking fields for models
    // that do not reason, while a false default would silently re-enable
    // reasoning on the model that does.
    #[serde(default = "default_true")]
    tools: bool,
    /// Absent means the provider did not say; assume it cannot read images so a
    /// photo is never sent to a text-only endpoint.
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

/// Endpoint families that accept a chat completion request. A model that only
/// lists `image-generation`, `video-generation`, `embeddings` or `audio-chat`
/// cannot be the target of this chat UI.
const CHAT_ENDPOINTS: [&str; 6] = [
    "openai",
    "openai-response",
    "gemini",
    "anthropic",
    "anthropic-compatible",
    "system-one",
];

/// Decide whether a catalog entry can answer a chat turn. When the gateway
/// publishes neither field, keep the model: a missing list is not evidence that
/// the model is unusable.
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
            tags.split(',').map(str::trim).any(|tag| tag == "text" || tag == "audio")
        }
        None => true,
    }
}

pub struct CatalogCache {
    inner: Arc<Inner>,
}

struct Inner {
    /// The base URL is part of the cache key: switching the active provider must
    /// not serve the previous provider's model list.
    entries: Mutex<Option<(String, Instant, Vec<ModelInfo>)>>,
    /// Only one background refresh runs at a time; a provider outage must not
    /// turn every request into its own fetch attempt.
    refreshing: AtomicBool,
}

impl CatalogCache {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Inner {
                entries: Mutex::new(None),
                refreshing: AtomicBool::new(false),
            }),
        }
    }

    pub async fn list(&self, client: &reqwest::Client, provider: &Provider) -> Vec<ModelInfo> {
        // A cached catalog is served even after it ages out. The upstream call
        // is slow enough that waiting on it delays the first visible token, so
        // the stale copy is returned and a refresh happens in the background.
        let cached = {
            let guard = self.inner.entries.lock().await;
            guard
                .as_ref()
                .map(|(base_url, at, entries)| (base_url.clone(), *at, entries.clone()))
        };

        if let Some((base_url, fetched_at, entries)) = cached {
            if base_url == provider.base_url {
                if fetched_at.elapsed() >= FRESH_FOR {
                    self.refresh_in_background(client.clone(), provider.clone());
                }
                return entries;
            }
        }

        self.refresh(client, provider).await
    }

    async fn refresh(&self, client: &reqwest::Client, provider: &Provider) -> Vec<ModelInfo> {
        refresh_into(&self.inner, client, provider).await
    }

    fn refresh_in_background(&self, client: reqwest::Client, provider: Provider) {
        if self.inner.refreshing.swap(true, Ordering::AcqRel) {
            return;
        }

        let inner = Arc::clone(&self.inner);
        tokio::spawn(async move {
            refresh_into(&inner, &client, &provider).await;
            inner.refreshing.store(false, Ordering::Release);
        });
    }

    pub async fn resolve(
        &self,
        client: &reqwest::Client,
        provider: &Provider,
        model: &str,
    ) -> ModelInfo {
        let entries = self.list(client, provider).await;
        entries
            .into_iter()
            .find(|entry| entry.id == model)
            .unwrap_or_else(|| ModelInfo {
                id: model.to_string(),
                context_window: 128_000,
                max_output: 8_192,
                tools: true,
                chat: true,
                vision: false,
                // Unknown capability: assume the gateway knows what to do with
                // an explicit thinking policy rather than silently using the
                // provider default.
                reasoning: true,
                thinking_can_disable: true,
                thinking_levels: Vec::new(),
            })
    }
}

async fn refresh_into(
    inner: &Inner,
    client: &reqwest::Client,
    provider: &Provider,
) -> Vec<ModelInfo> {
    match fetch(client, &provider.base_url, &provider.api_key).await {
        Ok(entries) if !entries.is_empty() => {
            *inner.entries.lock().await =
                Some((provider.base_url.clone(), Instant::now(), entries.clone()));
            entries
        }
        // A provider that does not implement /models still works; the run
        // falls back to a 128k window and the UI says the window is unknown.
        Ok(_) => Vec::new(),
        Err(error) => {
            eprintln!("model catalog unavailable: {error}");
            Vec::new()
        }
    }
}

async fn fetch(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
) -> Result<Vec<ModelInfo>, String> {
    let response = client
        .get(format!("{base_url}/models"))
        .bearer_auth(api_key)
        .send()
        .await
        .map_err(|error| error.to_string())?;

    if !response.status().is_success() {
        return Err(format!("status {}", response.status()));
    }

    let catalog: Catalog = response.json().await.map_err(|error| error.to_string())?;
    let mut entries: Vec<ModelInfo> = catalog.data.into_iter().map(to_model_info).collect();
    entries.sort_by(|left, right| left.id.cmp(&right.id));
    Ok(entries)
}

fn to_model_info(entry: Entry) -> ModelInfo {
    let chat = can_chat(&entry);
    let capabilities = entry.capabilities;
    ModelInfo {
        id: entry.id,
        context_window: entry.context_length.unwrap_or(128_000),
        max_output: entry.max_completion_tokens.unwrap_or(8_192),
        tools: capabilities.as_ref().map(|cap| cap.tools).unwrap_or(true),
        chat,
        vision: capabilities.as_ref().map(|cap| cap.vision).unwrap_or(false),
        reasoning: capabilities
            .as_ref()
            .map(|cap| cap.reasoning)
            .unwrap_or(true),
        thinking_can_disable: capabilities
            .as_ref()
            .map(|cap| cap.thinking_can_disable)
            .unwrap_or(true),
        thinking_levels: entry.thinking_levels,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(json: &str) -> ModelInfo {
        let catalog: Catalog = serde_json::from_str(json).expect("catalog parses");
        to_model_info(catalog.data.into_iter().next().expect("one entry"))
    }

    #[test]
    fn reads_thinking_capabilities_from_the_catalog() {
        let info = parse(
            r#"{"data":[{
                "id": "vendor/reasoner",
                "context_length": 1000000,
                "max_completion_tokens": 384000,
                "capabilities": {
                    "tools": true,
                    "reasoning": true,
                    "thinking_can_disable": false
                },
                "thinking_levels": ["low", "high"]
            }]}"#,
        );

        assert_eq!(info.context_window, 1_000_000);
        assert_eq!(info.max_output, 384_000);
        assert!(info.reasoning);
        assert!(!info.thinking_can_disable);
        assert_eq!(info.thinking_levels, vec!["low", "high"]);
    }

    #[test]
    fn missing_capabilities_are_optimistic_not_silent() {
        let info = parse(r#"{"data":[{"id": "m"}]}"#);

        assert!(info.tools);
        assert!(info.chat);
        assert!(info.reasoning);
        assert!(info.thinking_can_disable);
        assert!(info.thinking_levels.is_empty());
    }

    #[test]
    fn reads_the_endpoint_types_that_decide_whether_a_model_can_chat() {
        let chat = parse(
            r#"{"data":[{"id": "vendor/chat", "supported_endpoint_types": ["openai", "openai-response"]}]}"#,
        );
        let image = parse(
            r#"{"data":[{"id": "vendor/image", "supported_endpoint_types": ["image-generation"]}]}"#,
        );
        let video = parse(
            r#"{"data":[{"id": "vendor/video", "supported_endpoint_types": ["video-generation", "video-fetch"], "tags": "Video"}]}"#,
        );

        assert!(chat.chat);
        assert!(!image.chat);
        assert!(!video.chat);
    }

    #[test]
    fn falls_back_to_tags_when_endpoint_types_are_absent() {
        assert!(parse(r#"{"data":[{"id": "m", "tags": "Text,Image"}]}"#).chat);
        assert!(!parse(r#"{"data":[{"id": "m", "tags": "Embedding"}]}"#).chat);
    }
}

pub type SharedCatalog = Arc<CatalogCache>;
