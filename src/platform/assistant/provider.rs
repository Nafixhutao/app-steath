use laravel::db;
use laravel::http::client;
use laravel::model::create;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::models::AssistantProvider;
use crate::platform::assistant::config::{self, Provider};
use crate::platform::secrets;

/// What the Admin Console shows. The sealed key is never included, only whether
/// one exists and a fixed mask.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSummary {
    pub id: String,
    pub label: String,
    pub base_url: String,
    pub default_model: Option<String>,
    pub active: bool,
    pub has_key: bool,
    pub key_preview: String,
}

fn summary(row: AssistantProvider) -> ProviderSummary {
    ProviderSummary {
        id: row.id,
        label: row.label,
        base_url: row.base_url,
        default_model: row.default_model,
        active: row.active,
        has_key: row.api_key_encrypted.is_some(),
        key_preview: if row.api_key_encrypted.is_some() {
            secrets::MASKED_VALUE.to_owned()
        } else {
            String::new()
        },
    }
}

pub async fn list() -> laravel::Result<Vec<ProviderSummary>> {
    let rows = AssistantProvider::query()
        .order_by(AssistantProvider::active.desc())
        .order_by(AssistantProvider::label.asc())
        .get()
        .await?;

    Ok(rows.into_iter().map(summary).collect())
}

fn label(value: Option<&str>) -> laravel::Result<String> {
    let value = value.unwrap_or_default().trim();
    if value.is_empty() {
        return Err(invalid("Enter the provider name."));
    }
    if value.chars().count() > 80 {
        return Err(invalid("The provider name is too long."));
    }
    Ok(value.to_owned())
}

fn base_url(value: Option<&str>) -> laravel::Result<String> {
    let value = value.unwrap_or_default().trim();
    if value.is_empty() {
        return Err(invalid("Enter the provider base URL."));
    }
    if value.chars().count() > 2_048 {
        return Err(invalid("Base URL provider terlalu panjang."));
    }
    let url = url::Url::parse(value).map_err(|_| invalid("Enter the full URL, such as https://api.example.com/v1."))?;
    let Some(host) = url.host_str().filter(|host| !host.is_empty()) else {
        return Err(invalid("The provider base URL must be http or https and have a host."));
    };
    if !matches!(url.scheme(), "http" | "https") {
        return Err(invalid("The provider base URL must be http or https and have a host."));
    }
    if is_metadata_host(host) {
        return Err(invalid(
            "The provider base URL must not point at a cloud metadata address.",
        ));
    }
    Ok(value.trim_end_matches('/').to_owned())
}

fn is_metadata_host(host: &str) -> bool {
    let normalized = host.trim_matches(['[', ']']).trim_end_matches('.').to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "metadata.google.internal" | "metadata.goog" | "169.254.169.254" | "fd00:ec2::254"
    ) {
        return true;
    }
    if let Ok(std::net::IpAddr::V4(v4)) = normalized.parse::<std::net::IpAddr>() {
        return v4.is_link_local();
    }
    false
}

fn default_model(value: Option<&str>) -> laravel::Result<Option<String>> {
    let value = value.unwrap_or_default().trim();
    if value.chars().count() > 200 {
        return Err(invalid("Id model default terlalu panjang."));
    }
    Ok((!value.is_empty()).then(|| value.to_owned()))
}

fn invalid(message: &str) -> laravel::Error {
    laravel::abort_with(StatusCode::UNPROCESSABLE_ENTITY, message)
}

async fn activate(id: &str) -> laravel::Result<()> {
    // The partial unique index allows one active row: clear the old one first.
    db::query!(
        r#"UPDATE "assistant_provider" SET "active" = false, "updatedAt" = now()
           WHERE "active" AND "id" <> {id}"#
    )
    .update()
    .await?;
    db::query!(r#"UPDATE "assistant_provider" SET "active" = true, "updatedAt" = now() WHERE "id" = {id}"#)
        .update()
        .await?;
    Ok(())
}

pub async fn save(
    id: Option<&str>,
    label_value: Option<&str>,
    base_url_value: Option<&str>,
    api_key_value: Option<&str>,
    default_model_value: Option<&str>,
    make_active: bool,
) -> laravel::Result<ProviderSummary> {
    let typed_key = api_key_value.unwrap_or_default().trim();

    if let Some(id) = id.filter(|id| !id.trim().is_empty()) {
        let mut current = AssistantProvider::query().find(id).await?.or_abort(404)?;

        let label = match label_value {
            Some(value) => label(Some(value))?,
            None => current.label.clone(),
        };
        let base_url = match base_url_value {
            Some(value) => base_url(Some(value))?,
            None => current.base_url.clone(),
        };
        let model = match default_model_value {
            Some(value) => default_model(Some(value))?,
            None => current.default_model.clone(),
        };
        let encrypted = if typed_key.is_empty() {
            None
        } else {
            Some(secrets::encrypt(typed_key)?)
        };

        let has_key = encrypted.is_some() || current.api_key_encrypted.is_some();
        laravel::model::update!(current {
            label: label.clone(),
            base_url: base_url.clone(),
            default_model: model.clone(),
            api_key_encrypted: encrypted.clone().or_else(|| current.api_key_encrypted.clone()),
        })
        .await?;

        if make_active {
            activate(id).await?;
        }

        return Ok(ProviderSummary {
            id: id.to_owned(),
            label,
            base_url,
            default_model: model,
            active: make_active || current.active,
            has_key,
            key_preview: if has_key {
                secrets::MASKED_VALUE.to_owned()
            } else {
                String::new()
            },
        });
    }

    let label = label(label_value)?;
    let base_url = base_url(base_url_value)?;
    let model = default_model(default_model_value)?;
    let encrypted = if typed_key.is_empty() {
        None
    } else {
        Some(secrets::encrypt(typed_key)?)
    };

    let created = create!(AssistantProvider {
        id: str::uuid().to_string(),
        label,
        base_url,
        api_key_encrypted: encrypted,
        default_model: model,
        active: false,
    })
    .await?;

    // The first provider becomes active automatically; later ones wait.
    let existing = db::table("assistant_provider").count().await?;
    if make_active || existing <= 1 {
        activate(&created.id).await?;
        if let Some(row) = AssistantProvider::query().find(&created.id).await? {
            return Ok(summary(row));
        }
    }

    Ok(summary(created))
}

pub async fn delete(id: &str) -> laravel::Result<()> {
    let row = AssistantProvider::query().find(id).await?.or_abort(404)?;
    let was_active = row.active;

    row.delete().await?;

    if was_active {
        // The most recently edited remaining provider takes over, so the chat
        // does not silently fall back to the deployment default.
        if let Some(next) = AssistantProvider::query()
            .order_by(AssistantProvider::updated_at.desc())
            .first()
            .await?
        {
            activate(&next.id).await?;
        }
    }

    Ok(())
}

/// The provider a run should use: the active database row, else the deployment
/// environment. `None` means the assistant cannot answer yet.
pub async fn active() -> laravel::Result<Option<Provider>> {
    let row = AssistantProvider::query()
        .filter(AssistantProvider::active.eq(true))
        .first()
        .await?;
    match row {
        Some(row) => {
            let api_key = match &row.api_key_encrypted {
                Some(sealed) => secrets::decrypt(sealed)?,
                None => String::new(),
            };
            Ok(Some(Provider {
                id: Some(row.id),
                label: row.label,
                base_url: row.base_url,
                api_key,
                default_model: row.default_model,
            }))
        }
        None => Ok(config::deployment_provider(config::deployment_model().as_deref())),
    }
}

/// The provider Test button. With an id it reads the stored key; otherwise it
/// uses the fields the admin just typed, so a provider can be checked before it
/// is saved.
pub async fn test(
    id: Option<&str>,
    base_url_value: Option<&str>,
    api_key_value: Option<&str>,
) -> laravel::Result<serde_json::Value> {
    let (base_url, api_key) = match id.filter(|id| !id.trim().is_empty()) {
        Some(id) => {
            let row = AssistantProvider::query().find(id).await?.or_abort(404)?;
            let key = match &row.api_key_encrypted {
                Some(sealed) => secrets::decrypt(sealed)?,
                None => String::new(),
            };
            (row.base_url, key)
        }
        None => (
            base_url(base_url_value)?,
            api_key_value.unwrap_or_default().trim().to_owned(),
        ),
    };

    let response = client::get(format!("{base_url}/models"))
        .token(&api_key)
        .timeout(20.seconds())
        .await;

    match response {
        Ok(response) if response.successful() => Ok(serde_json::json!({
            "ok": true,
            "models": response.json::<serde_json::Value>()
                .ok()
                .and_then(|body| body.get("data").and_then(|data| data.as_array().map(Vec::len)))
                .unwrap_or(0),
        })),
        Ok(response) => Ok(serde_json::json!({
            "ok": false,
            "message": format!("Provider menolak permintaan: HTTP {}.", response.status().as_u16()),
        })),
        Err(error) => Ok(serde_json::json!({
            "ok": false,
            "message": format!("The provider cannot be reached: {error}"),
        })),
    }
}
