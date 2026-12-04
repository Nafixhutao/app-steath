use std::{
    env,
    path::{Path, PathBuf},
};

/// Everything the runtime needs to know at process start. Values come from the
/// environment so the image stays the same on every node.
#[derive(Clone, Debug)]
pub struct Config {
    pub secret: String,
    pub listen: String,
    pub data_dir: PathBuf,
    pub workspaces_dir: PathBuf,
    pub repos_dir: PathBuf,
    pub codex_home: PathBuf,
    pub codex_bin: String,
    pub codex_model: Option<String>,
    pub codex_base_instructions: PathBuf,
    pub codex_provider_base_url: Option<String>,
    pub codex_provider_api_key: Option<String>,
    pub max_sessions: usize,
    pub provision_timeout_secs: u64,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let secret = env::var("AGENT_RUNTIME_SECRET").unwrap_or_default();
        if secret.trim().len() < 16 {
            return Err("AGENT_RUNTIME_SECRET must be set to at least 16 characters".to_string());
        }

        let data_dir = PathBuf::from(
            env::var("AGENT_RUNTIME_DATA_DIR")
                .unwrap_or_else(|_| "/var/lib/stealth-agent-runtime".to_string()),
        );
        let workspaces_dir = env::var("AGENT_RUNTIME_WORKSPACES_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| data_dir.join("workspaces"));
        let repos_dir = env::var("AGENT_RUNTIME_REPOS_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| data_dir.join("repos"));
        let codex_home = env::var("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| data_dir.join("codex"));

        let max_sessions = env::var("AGENT_RUNTIME_MAX_SESSIONS")
            .ok()
            .and_then(|value| value.parse::<usize>().ok())
            .filter(|value| *value > 0)
            .unwrap_or(4);
        let provision_timeout_secs = env::var("AGENT_RUNTIME_PROVISION_TIMEOUT_SECS")
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
            .filter(|value| *value > 0)
            .unwrap_or(300);

        Ok(Self {
            secret,
            listen: env::var("AGENT_RUNTIME_LISTEN").unwrap_or_else(|_| "0.0.0.0:8790".to_string()),
            data_dir,
            workspaces_dir,
            repos_dir,
            codex_home,
            codex_bin: env::var("AGENT_RUNTIME_CODEX_BIN").unwrap_or_else(|_| "codex".to_string()),
            codex_model: env::var("AGENT_RUNTIME_CODEX_MODEL")
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty()),
            codex_base_instructions: PathBuf::from(
                env::var("AGENT_RUNTIME_CODEX_BASE_INSTRUCTIONS").unwrap_or_else(|_| {
                    "/usr/local/share/stealth/codex-base-instructions.md".to_string()
                }),
            ),
            codex_provider_base_url: env::var("AGENT_RUNTIME_CODEX_BASE_URL")
                .ok()
                .map(|value| value.trim().trim_end_matches('/').to_string())
                .filter(|value| !value.is_empty()),
            codex_provider_api_key: env::var("AGENT_RUNTIME_CODEX_API_KEY")
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty()),
            max_sessions,
            provision_timeout_secs,
        })
    }

    /// Codex only reads provider credentials from `~/.codex/config.toml` plus an
    /// environment variable named by `env_key`. Writing the file at boot keeps
    /// the deployment environment the single source of truth and avoids baking a
    /// key into the image.
    pub async fn prepare_codex_home(&self) -> Result<(), String> {
        tokio::fs::create_dir_all(&self.codex_home)
            .await
            .map_err(|error| format!("create CODEX_HOME: {error}"))?;
        tokio::fs::create_dir_all(self.codex_home.join("sessions"))
            .await
            .map_err(|error| format!("create CODEX_HOME/sessions: {error}"))?;

        let Some(base_url) = &self.codex_provider_base_url else {
            return Ok(());
        };

        let model = self.codex_model.as_deref().unwrap_or("gpt-5.1-codex");
        let catalog = self.write_model_catalog(model).await;
        let catalog_line = match &catalog {
            Some(path) => format!("model_catalog_json = {path:?}\n"),
            None => String::new(),
        };
        let config = format!(
            concat!(
                "model = {model:?}\n",
                "model_provider = \"stealth\"\n",
                "{catalog_line}",
                "approval_policy = \"never\"\n",
                "sandbox_mode = \"danger-full-access\"\n",
                "\n",
                "[model_providers.stealth]\n",
                "name = \"Stealth\"\n",
                "base_url = {base_url:?}\n",
                "env_key = \"AGENT_RUNTIME_CODEX_API_KEY\"\n",
                "wire_api = \"responses\"\n",
            ),
            model = model,
            base_url = base_url,
            catalog_line = catalog_line,
        );

        let path = self.codex_home.join("config.toml");
        write_if_changed(&path, config.as_bytes())
            .await
            .map_err(|error| format!("write CODEX_HOME/config.toml: {error}"))?;
        Ok(())
    }

    /// Codex ships metadata for a fixed set of OpenAI models. Anything else is
    /// resolved with a synthetic fallback and Codex warns on every turn that it
    /// lacks metadata. A catalog file makes the provider model explicit without
    /// changing the wire protocol, so the runtime writes one entry per process
    /// from the base instructions shipped with the pinned Codex version.
    async fn write_model_catalog(&self, model: &str) -> Option<PathBuf> {
        let instructions = match tokio::fs::read_to_string(&self.codex_base_instructions).await {
            Ok(text) if !text.trim().is_empty() => text,
            Ok(_) => {
                eprintln!(
                    "agent-runtime: {} is empty; keeping the Codex fallback model metadata",
                    self.codex_base_instructions.display()
                );
                return None;
            }
            Err(error) => {
                eprintln!(
                    "agent-runtime: cannot read {}: {error}; keeping the Codex fallback model metadata",
                    self.codex_base_instructions.display()
                );
                return None;
            }
        };

        let catalog = serde_json::to_vec_pretty(&model_catalog(model, &instructions)).ok()?;
        let mut contents = catalog;
        contents.push(b'\n');
        let path = self.codex_home.join("model-catalog.json");
        match write_if_changed(&path, &contents).await {
            Ok(()) => Some(path),
            Err(error) => {
                eprintln!(
                    "agent-runtime: cannot write {}: {error}; keeping the Codex fallback model metadata",
                    path.display()
                );
                None
            }
        }
    }

    pub async fn ensure_dirs(&self) -> Result<(), String> {
        for dir in [
            self.data_dir.clone(),
            self.workspaces_dir.clone(),
            self.repos_dir.clone(),
            self.data_dir.join("sessions"),
        ] {
            tokio::fs::create_dir_all(&dir)
                .await
                .map_err(|error| format!("create {}: {error}", dir.display()))?;
        }
        Ok(())
    }
}

async fn write_if_changed(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    if let Ok(existing) = tokio::fs::read(path).await {
        if existing == contents {
            return Ok(());
        }
    }
    let tmp = path.with_extension("toml.tmp");
    tokio::fs::write(&tmp, contents).await?;
    tokio::fs::rename(&tmp, path).await
}

/// Mirrors `model_info_from_slug` in Codex's models manager, which is what an
/// unknown slug resolves to today. The only difference is that a catalog entry
/// has an explicit origin, so Codex no longer warns about missing metadata.
fn model_catalog(model: &str, instructions: &str) -> serde_json::Value {
    serde_json::json!({
        "models": [{
            "slug": model,
            "display_name": model,
            "description": null,
            "supported_reasoning_levels": [],
            "shell_type": "unified_exec",
            "visibility": "none",
            "supported_in_api": true,
            "priority": 99,
            "additional_speed_tiers": [],
            "service_tiers": [],
            "default_service_tier": null,
            "availability_nux": null,
            "upgrade": null,
            "include_skills_usage_instructions": false,
            "include_plugin_usage_instructions": false,
            "include_apps_usage_instructions": false,
            "supports_reasoning_summary_parameter": true,
            "default_reasoning_summary": "auto",
            "support_verbosity": false,
            "default_verbosity": null,
            "apply_patch_tool_type": null,
            "web_search_tool_type": "text",
            "truncation_policy": { "mode": "bytes", "limit": 10_000 },
            "supports_image_detail_original": false,
            "context_window": 272_000,
            "max_context_window": 272_000,
            "auto_compact_token_limit": null,
            "comp_hash": null,
            "effective_context_window_percent": 95,
            "experimental_supported_tools": [],
            "input_modalities": ["text", "image"],
            "supports_search_tool": false,
            "supports_experimental_context": false,
            "use_responses_lite": false,
            "supports_reasoning_effort_updates": false,
            "node_repl_auto_review_required": false,
            "node_repl_disabled": false,
            "auto_review_model_override": null,
            "model_specialty": null,
            "tool_mode": null,
            "multi_agent_version": null,
            "multi_agent_reasoning_effort": null,
            "multi_agent_tools_in_code_mode": null,
            "guardian": null,
            "base_instructions": instructions,
        }]
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_describes_the_configured_model_once() {
        let catalog = model_catalog("tokenrouter/some-model", "You are Codex.");
        let models = catalog["models"].as_array().expect("models array");
        assert_eq!(models.len(), 1);
        assert_eq!(models[0]["slug"], "tokenrouter/some-model");
        assert_eq!(models[0]["base_instructions"], "You are Codex.");
        assert_eq!(models[0]["shell_type"], "unified_exec");
        assert_eq!(models[0]["context_window"], 272_000);
    }

    #[test]
    fn catalog_entry_carries_every_required_model_info_field() {
        let catalog = model_catalog("custom/model", "instructions");
        let model = &catalog["models"][0];
        for field in [
            "slug",
            "display_name",
            "description",
            "supported_reasoning_levels",
            "shell_type",
            "visibility",
            "supported_in_api",
            "priority",
            "availability_nux",
            "upgrade",
            "support_verbosity",
            "default_verbosity",
            "apply_patch_tool_type",
            "truncation_policy",
            "experimental_supported_tools",
            "base_instructions",
        ] {
            assert!(model.get(field).is_some(), "{field}");
        }
    }
}
