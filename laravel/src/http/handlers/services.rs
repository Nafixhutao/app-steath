use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::deployments;
use crate::platform::organization_context;
use crate::platform::projects;
use crate::platform::services;
use crate::platform::volumes;

#[laravel::input]
#[validate(anyone)]
pub struct ServiceForm {
    #[validate(required, max_length(80))]
    pub name: String,
    #[validate(required)]
    pub repo_url: String,
    pub branch: Option<String>,
    pub dockerfile_path: Option<String>,
    pub container_port: Option<i32>,
    pub health_path: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct DeleteServiceForm {
    #[validate(required)]
    pub confirmation: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct AutoDeployForm {
    pub auto_deploy: Option<String>,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let services = services::list_all_detailed(&context.organization.id).await?;

    Ok(inertia::render(
        "Services/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            services,
            can_manage => allows(&context.member.role, Capability::Manage),
        },
    ))
}

pub async fn show(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let service = services::get(&context.organization.id, &service_id).await?;
    let project = projects::get(&context.organization.id, &service.project_id).await?;
    let deployments = deployments::list(&context.organization.id, &service_id).await?;
    let volume = volumes::get_service_volume(&context.organization.id, &service_id).await?;

    Ok(inertia::render(
        "Services/Show",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            service,
            project,
            deployments,
            volume,
            can_manage => allows(&context.member.role, Capability::Manage),
            can_deploy => allows(&context.member.role, Capability::Use),
        },
    ))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
    input: ValidRequest<ServiceForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let service = services::create_service(
        &context.organization.id,
        &project_id,
        &user.id,
        &input.name,
        &input.repo_url,
        input.branch.as_deref(),
        input.dockerfile_path.as_deref(),
        input.container_port,
        input.health_path.as_deref(),
    )
    .await?;

    Ok(Redirect::to(format!("/dashboard/services/{}", service.id)))
}

pub async fn update_auto_deploy(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
    input: ValidRequest<AutoDeployForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let enabled = matches!(input.auto_deploy.as_deref(), Some("on" | "1" | "true" | "yes"));

    services::set_auto_deploy(&context.organization.id, &service_id, &user.id, enabled).await?;

    Ok(Redirect::to(format!("/dashboard/services/{service_id}")))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
    input: ValidRequest<DeleteServiceForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let service =
        services::delete_service(&context.organization.id, &service_id, &user.id, &input.confirmation).await?;

    Ok(Redirect::to(format!("/dashboard/projects/{}", service.project_id)))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Service.")
    }
}
