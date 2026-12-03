use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::User;
use crate::platform::capabilities::{Capability, allows};
use crate::platform::deployments;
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
    require_use(&context.member)?;

    deployments::cancel(&context.organization.id, &deployment_id, &user.id).await?;

    Ok(Redirect::to(format!("/dashboard/services/{service_id}")))
}

fn require_use(member: &crate::models::Member) -> laravel::Result<()> {
    if crate::platform::capabilities::allows(&member.role, crate::platform::capabilities::Capability::Use) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh menjalankan Deployment.")
    }
}
