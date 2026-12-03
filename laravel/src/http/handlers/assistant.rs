use laravel::auth::Authenticated;
use laravel::http::Json;
use laravel::http::sse::{Event, EventStream};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use crate::http::handlers::admin::require_admin;
use crate::models::User;
use crate::platform::assistant::run::RunRequest;
use crate::platform::assistant::{catalog, config, provider, run, store, tools};

#[laravel::input]
#[validate(anyone)]
#[serde(rename_all = "camelCase")]
pub struct ProviderForm {
    pub id: Option<String>,
    pub source: Option<String>,
    pub label: Option<String>,
    pub base_url: Option<String>,
    pub api_key: Option<String>,
    pub default_model: Option<String>,
    pub active: Option<bool>,
}

#[laravel::input]
#[validate(anyone)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestForm {
    pub id: Option<String>,
    pub base_url: Option<String>,
    pub api_key: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
#[serde(rename_all = "camelCase")]
pub struct ConversationForm {
    pub model: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
#[serde(rename_all = "camelCase")]
pub struct ChatForm {
    pub id: String,
    pub messages: Vec<Value>,
    pub model: Option<String>,
    pub thinking: Option<String>,
    pub trigger: Option<String>,
}

/// The AI Chat page. Everything else is fetched after the first paint, so a
/// provider outage cannot keep the page from rendering.
pub async fn page(user: Authenticated<User>) -> laravel::Result<Page> {
    let user = &*user;
    require_admin(user)?;

    Ok(inertia::render(
        "Admin/AiChat",
        props! {
            user => user,
            enabled => config::config().enabled,
        },
    ))
}

/// Banner + model picker data. Answers 200 while disabled: a disabled feature is
/// a normal page state, not an error.
pub async fn status(user: Authenticated<User>) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    let config = config::config();
    if !config.enabled {
        return Ok(Json(json!({
            "enabled": false,
            "models": [],
            "defaultModel": null,
            "usage": null,
            "tools": [],
        })));
    }

    let active = provider::active().await?;
    let models = match &active {
        Some(provider) => catalog::list(provider).await,
        None => Vec::new(),
    };
    let usage = store::usage(&user.id, config.daily_token_budget).await.ok();
    let preferred = active
        .as_ref()
        .and_then(|provider| provider.default_model.clone())
        .or_else(config::deployment_model);
    let default_model = preferred
        .filter(|model| models.iter().any(|entry| &entry.id == model))
        .or_else(|| {
            models
                .iter()
                .find(|entry| entry.chat && entry.tools)
                .or_else(|| models.first())
                .map(|entry| entry.id.clone())
        });

    Ok(Json(json!({
        "enabled": true,
        "models": models,
        "defaultModel": default_model,
        "usage": usage,
        "tools": tools::names(),
    })))
}

/// Provider settings. Reads never include the key, only whether one exists.
pub async fn providers_list(user: Authenticated<User>) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    let providers = provider::list().await?;
    let deployment = if providers.is_empty() {
        config::deployment_provider(config::deployment_model().as_deref()).map(|provider| {
            json!({
                "label": provider.label,
                "baseUrl": provider.base_url,
                "defaultModel": provider.default_model,
                "hasKey": !provider.api_key.is_empty(),
            })
        })
    } else {
        None
    };

    Ok(Json(json!({ "providers": providers, "deployment": deployment })))
}

pub async fn providers_save(
    user: Authenticated<User>,
    form: ValidRequest<ProviderForm>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    // `source: "environment"` copies the deployment configuration into the
    // database once, after which rotation no longer needs a redeploy.
    if form.source.as_deref() == Some("environment") {
        let Some(env) = config::deployment_provider(config::deployment_model().as_deref()) else {
            return Err(laravel::abort_with(
                StatusCode::UNPROCESSABLE_ENTITY,
                "Deployment tidak punya provider default yang bisa diimpor.",
            ));
        };
        let saved = provider::save(
            None,
            Some(&env.label),
            Some(&env.base_url),
            Some(&env.api_key),
            env.default_model.as_deref(),
            true,
        )
        .await?;
        return Ok(Json(json!(saved)));
    }

    let saved = provider::save(
        form.id.as_deref(),
        form.label.as_deref(),
        form.base_url.as_deref(),
        form.api_key.as_deref(),
        form.default_model.as_deref(),
        form.active.unwrap_or(false),
    )
    .await?;

    Ok(Json(json!(saved)))
}

pub async fn providers_delete(
    user: Authenticated<User>,
    Params(provider_id): Params<String>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    provider::delete(&provider_id).await?;
    Ok(Json(json!({ "id": provider_id, "deleted": true })))
}

pub async fn providers_test(
    user: Authenticated<User>,
    form: ValidRequest<ProviderTestForm>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    let result = provider::test(form.id.as_deref(), form.base_url.as_deref(), form.api_key.as_deref()).await?;
    Ok(Json(result))
}

pub async fn conversations_list(user: Authenticated<User>) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    let conversations = store::list_conversations(&user.id).await?;
    Ok(Json(json!({ "conversations": conversations })))
}

pub async fn conversations_store(
    user: Authenticated<User>,
    form: ValidRequest<ConversationForm>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    let model = form
        .model
        .as_deref()
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            config::deployment_provider(config::deployment_model().as_deref())
                .and_then(|provider| provider.default_model)
        });
    let conversation = store::create_conversation(&user.id, model.as_deref()).await?;
    Ok(Json(json!(conversation)))
}

pub async fn conversations_show(
    user: Authenticated<User>,
    Params(conversation_id): Params<String>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    Ok(Json(json!(store::get_conversation(&user.id, &conversation_id).await?)))
}

pub async fn conversations_destroy(
    user: Authenticated<User>,
    Params(conversation_id): Params<String>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    require_admin(user)?;

    store::archive_conversation(&user.id, &conversation_id).await?;
    Ok(Json(json!({ "id": conversation_id, "archived": true })))
}

/// Starts one run and streams its frames as SSE. Messages are persisted before
/// the stream starts, so a dropped connection still leaves the question stored.
pub async fn chat(user: Authenticated<User>, form: ValidRequest<ChatForm>) -> laravel::Result<EventStream> {
    let user = &*user;
    require_admin(user)?;
    config::require_enabled(&config::config())?;

    if form.messages.is_empty() {
        return Err(laravel::abort_with(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Tidak ada pesan untuk dijawab.",
        ));
    }
    if form
        .messages
        .last()
        .and_then(|message| message.get("role"))
        .and_then(Value::as_str)
        != Some("user")
    {
        return Err(laravel::abort_with(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Pesan terakhir harus dari pengguna.",
        ));
    }

    let conversation = store::require_conversation(&user.id, &form.id).await?;
    let model = form
        .model
        .as_deref()
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .map(str::to_owned)
        .or_else(|| conversation.model.clone());

    let regenerate = form.trigger.as_deref() == Some("regenerate-message");
    store::save_messages(&user.id, &form.id, model.as_deref(), &form.messages, regenerate).await?;

    let request = RunRequest {
        conversation_id: form.id.clone(),
        admin_user_id: user.id.clone(),
        model,
        messages: form.messages.clone(),
        regenerate,
    };

    let (tx, mut rx) = mpsc::unbounded_channel();
    // Runs inside the request's application context, so the run can use the
    // database and the provider client after the handler returns.
    laravel::task::spawn(async move {
        run::execute(request, tx).await;
    });

    Ok(EventStream::channel(async move |sse| {
        while let Some(event) = rx.recv().await {
            sse.send(Event::new("assistant", Json(event))).await?;
        }
        Ok(())
    }))
}
