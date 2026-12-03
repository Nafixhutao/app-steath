use laravel::model::model;
use laravel::time::Timestamp;

/// One OpenAI-compatible gateway the Console Assistant may talk to. The key is
/// sealed with `ENV_ENCRYPTION_KEY` and only decrypted in the run process.
#[model(table = "assistant_provider")]
pub struct AssistantProvider {
    pub id: String,
    pub label: String,
    #[column("baseUrl")]
    pub base_url: String,
    #[column("apiKeyEncrypted")]
    pub api_key_encrypted: Option<String>,
    #[column("defaultModel")]
    pub default_model: Option<String>,
    pub active: bool,
    #[column("createdAt")]
    pub created_at: Timestamp,
    #[column("updatedAt")]
    pub updated_at: Timestamp,
}
