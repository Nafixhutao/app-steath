use laravel::auth::Authenticated;
use laravel::http::sse::{Event, EventStream};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::stream::StreamExt;

use crate::models::User;
use crate::platform::capabilities::{Capability, allows};
use crate::platform::deployments;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::organization_context;
use crate::platform::projects;
use crate::platform::services;

pub async fn show(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, deployment_id)): Params<(String, String)>,
) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let service = services::get(&context.organization.id, &service_id).await?;
    let project = projects::get(&context.organization.id, &service.project_id).await?;
    let deployment = deployments::get(&context.organization.id, &deployment_id).await?;

    Ok(inertia::render(
        "Deployments/Show",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            service,
            project,
            deployment,
            can_deploy => allows(&context.member.role, Capability::Use),
        },
    ))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_use(&context.member)?;

    deployments::trigger(&context.organization.id, &service_id, &user.id).await?;

    Ok(Redirect::to(format!("/dashboard/services/{service_id}")))
}

pub async fn cancel(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, deployment_id)): Params<(String, String)>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    deployments::cancel(&context.organization.id, &deployment_id, &user.id).await?;

    Ok(Redirect::to(format!("/dashboard/services/{service_id}")))
}

/// Rebuilds the exact commit of an earlier Deployment. This is a new Build, so
/// it lands on the history like any other Deployment.
pub async fn redeploy(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, deployment_id)): Params<(String, String)>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let deployment = deployments::redeploy(&context.organization.id, &deployment_id, &user.id).await?;

    Ok(Redirect::to(format!(
        "/dashboard/services/{service_id}/deployments/{}",
        deployment.id
    )))
}

/// Starts the image an earlier Deployment built, without rebuilding it.
pub async fn rollback(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, deployment_id)): Params<(String, String)>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let deployment = deployments::rollback(&context.organization.id, &deployment_id, &user.id).await?;

    Ok(Redirect::to(format!(
        "/dashboard/services/{service_id}/deployments/{}",
        deployment.id
    )))
}

#[laravel::query]
pub struct LogQuery {
    #[default]
    pub after: i64,
}

/// Relays the Node Agent's build log (NDJSON) as SSE events. The `after`
/// cursor lets EventSource reconnect after a dropped connection without
/// duplicating or losing a line.
pub async fn logs(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, deployment_id)): Params<(String, String)>,
    Query(query): Query<LogQuery>,
) -> laravel::Result<EventStream> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let service = services::get(&context.organization.id, &service_id).await?;
    let deployment = deployments::get(&context.organization.id, &deployment_id).await?;

    if deployment.service_id != service.id {
        return Err(laravel::abort_with(
            laravel::http::StatusCode::NOT_FOUND,
            "Deployment tidak ditemukan pada Service ini.",
        ));
    }

    let node = nodes::require_healthy().await?;
    let upstream = node_agent::open_build_logs(&node, &deployment_id, query.after).await?;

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
                    sse.send(Event::new("build", line)).await?;
                }
            }
        }

        Ok(())
    }))
}

fn require_use(member: &crate::models::Member) -> laravel::Result<()> {
    if crate::platform::capabilities::allows(&member.role, crate::platform::capabilities::Capability::Use) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh menjalankan Deployment.")
    }
}

fn require_manage(member: &crate::models::Member) -> laravel::Result<()> {
    if crate::platform::capabilities::allows(&member.role, crate::platform::capabilities::Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Deployment.")
    }
}
