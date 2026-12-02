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
        let config = format!(
            concat!(
                "model = {model:?}\n",
                "model_provider = \"stealth\"\n",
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
        );

        let path = self.codex_home.join("config.toml");
        write_if_changed(&path, config.as_bytes())
            .await
            .map_err(|error| format!("write CODEX_HOME/config.toml: {error}"))?;
        Ok(())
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
