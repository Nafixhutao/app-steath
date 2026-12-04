use laravel::auth::Authenticated;
use laravel::http::sse::{Event, EventStream};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::stream::StreamExt;

use serde_json::{Value, json};

use crate::models::User;
use crate::platform::agent_runtime;
use crate::platform::organization_context;

const MAX_TITLE: usize = 120;
const MAX_REPO_URL: usize = 500;
const MAX_REF: usize = 120;
const MAX_MODEL: usize = 200;
const MAX_PROMPT: usize = 20_000;

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidSession(pub String);

#[laravel::input]
#[validate(anyone)]
#[serde(rename_all = "camelCase")]
pub struct SessionForm {
    pub title: Option<String>,
    #[validate(required)]
    pub repo_url: String,
    pub base_ref: Option<String>,
    pub branch: Option<String>,
    pub model: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct PromptForm {
    #[validate(required)]
    pub prompt: String,
}

#[laravel::query]
pub struct EventsQuery {
    #[default]
    pub after: i64,
}

fn text(value: Option<&str>, limit: usize) -> Option<String> {
    let value = value?.trim();
    if value.is_empty() || value.chars().count() > limit {
        return None;
    }
    Some(value.to_owned())
}

pub async fn show(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;

    Ok(inertia::render(
        "AiAgent/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            enabled => agent_runtime::configured(),
        },
    ))
}

pub async fn status(user: Authenticated<User>, session: Session) -> laravel::Result<Json<Value>> {
    let user = &*user;
    organization_context::require(user, &session).await?;

    if !agent_runtime::configured() {
        return Ok(Json(json!({ "enabled": false, "info": null })));
    }

    let info = agent_runtime::info().await.ok();
    Ok(Json(json!({ "enabled": info.is_some(), "info": info })))
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Json<Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let sessions = agent_runtime::list_sessions(&context.organization.id).await?;

    Ok(Json(json!(sessions)))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Valid(form): Valid<SessionForm>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;

    let repo_url = form.repo_url.trim();
    if repo_url.is_empty() || repo_url.chars().count() > MAX_REPO_URL || !is_public_https(repo_url) {
        return Err(InvalidSession("Repository URL harus berupa clone URL HTTPS publik.".into()).into());
    }

    let title = text(form.title.as_deref(), MAX_TITLE).unwrap_or_else(|| {
        repo_url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .filter(|part| !part.is_empty())
            .unwrap_or("New agent session")
            .to_owned()
    });
    let base_ref = text(form.base_ref.as_deref(), MAX_REF).unwrap_or_else(|| "main".to_owned());
    let branch = text(form.branch.as_deref(), MAX_REF);
    let model = text(form.model.as_deref(), MAX_MODEL);

    let created = agent_runtime::create_session(
        &context.organization.id,
        &user.id,
        &title,
        repo_url,
        &base_ref,
        branch.as_deref(),
        model.as_deref(),
    )
    .await?;

    crate::platform::audit::record(
        "agent.session.created",
        &context.organization.id,
        Some(&user.id),
        None,
        json!({
            "sessionId": created["id"],
            "repoUrl": repo_url,
            "baseRef": base_ref,
        }),
    )
    .await?;

    Ok(Json(created))
}

pub async fn show_session(
    user: Authenticated<User>,
    session: Session,
    Params(session_id): Params<String>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;

    Ok(Json(
        agent_runtime::get_session(&context.organization.id, &session_id).await?,
    ))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(session_id): Params<String>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    agent_runtime::delete_session(&context.organization.id, &session_id).await?;

    crate::platform::audit::record(
        "agent.session.deleted",
        &context.organization.id,
        Some(&user.id),
        None,
        json!({ "sessionId": session_id }),
    )
    .await?;

    Ok(Json(json!({ "deleted": true })))
}

pub async fn prompt(
    user: Authenticated<User>,
    session: Session,
    Params(session_id): Params<String>,
    Valid(form): Valid<PromptForm>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;

    let prompt = form.prompt.trim();
    if prompt.is_empty() || prompt.chars().count() > MAX_PROMPT {
        return Err(InvalidSession("Prompt wajib diisi dan tidak boleh terlalu panjang.".into()).into());
    }

    agent_runtime::prompt(&context.organization.id, &session_id, prompt).await?;

    Ok(Json(json!({ "accepted": true })))
}

pub async fn interrupt(
    user: Authenticated<User>,
    session: Session,
    Params(session_id): Params<String>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    agent_runtime::interrupt(&context.organization.id, &session_id).await?;

    Ok(Json(json!({ "interrupted": true })))
}

pub async fn diff(
    user: Authenticated<User>,
    session: Session,
    Params(session_id): Params<String>,
) -> laravel::Result<Json<Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;

    Ok(Json(agent_runtime::diff(&context.organization.id, &session_id).await?))
}

/// Relays the runtime's NDJSON frames as SSE events. A reconnect sends `after`,
/// so no frame is lost and no frame is rendered twice.
pub async fn events(
    user: Authenticated<User>,
    session: Session,
    Params(session_id): Params<String>,
    Query(query): Query<EventsQuery>,
) -> laravel::Result<EventStream> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let upstream = agent_runtime::open_events(&context.organization.id, &session_id, query.after).await?;

    let mut chunks = upstream.chunks();
    let mut buffer: Vec<u8> = Vec::new();

    Ok(EventStream::channel(async move |sse| {
        while let Some(chunk) = chunks.next().await {
            let chunk = chunk.map_err(|error| laravel::Error::msg(error.to_string()))?;
            buffer.extend_from_slice(&chunk);

            while let Some(position) = buffer.iter().position(|byte| *byte == b'\n') {
                let line = String::from_utf8_lossy(&buffer[..position]).trim().to_owned();
                buffer.drain(..=position);
                if !line.is_empty() {
                    sse.send(Event::new("agent", line)).await?;
                }
            }
        }

        Ok(())
    }))
}

/// A public clone URL: HTTPS only, because the runtime clones with no credential.
fn is_public_https(value: &str) -> bool {
    let rest = match value.strip_prefix("https://") {
        Some(rest) => rest,
        None => return false,
    };
    let mut parts = rest.split('/');
    let host = parts.next().unwrap_or_default();
    let path_parts = parts.filter(|part| !part.is_empty()).count();

    !host.is_empty() && !host.contains(char::is_whitespace) && path_parts > 0
}
