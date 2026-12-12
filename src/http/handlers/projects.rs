use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::databases;
use crate::platform::organization_context;
use crate::platform::projects::{self, ProjectSummary};
use crate::platform::services;
use crate::platform::storage;

/// The Project form is used by both create and update. An empty slug is
/// normalized from the name by the service layer, exactly as the old console did.
#[laravel::input]
#[validate(anyone)]
pub struct ProjectForm {
    #[validate(required, max_length(80))]
    pub name: String,
    pub slug: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct DeleteProjectForm {
    #[validate(required)]
    pub confirmation: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct SwitchOrganizationForm {
    #[validate(required)]
    pub organization_id: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let projects = projects::list(&context.organization.id).await?;

    Ok(inertia::render(
        "Projects/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            projects,
            can_manage => allows(&context.member.role, Capability::Manage),
        },
    ))
}

pub async fn show(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let project = projects::get(&context.organization.id, &project_id).await?;
    let services = services::list(&context.organization.id, &project_id).await?;
    let can_manage = allows(&context.member.role, Capability::Manage);
    let database = databases::get_project_database(&context.organization.id, &project_id, can_manage).await?;
    let storage = storage::get_project_storage(&context.organization.id, &project_id).await?;

    Ok(inertia::render(
        "Projects/Show",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            project,
            services,
            database,
            storage,
            can_manage => can_manage,
        },
    ))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    input: ValidRequest<ProjectForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let project =
        projects::create_project(&context.organization.id, &user.id, &input.name, input.slug.as_deref()).await?;

    Ok(Redirect::to(project_path(&project)))
}

pub async fn update(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
    input: ValidRequest<ProjectForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let project = projects::update_project(
        &context.organization.id,
        &project_id,
        &user.id,
        Some(&input.name),
        input.slug.as_deref(),
    )
    .await?;

    Ok(Redirect::to(project_path(&project)))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
    input: ValidRequest<DeleteProjectForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    projects::delete_project(&context.organization.id, &project_id, &user.id, &input.confirmation).await?;

    Ok(Redirect::to("/dashboard/projects"))
}

/// Switching the active Organization is a session write, so it lives with the
/// dashboard rather than with a resource handler.
pub async fn switch_organization(
    user: Authenticated<User>,
    session: Session,
    input: ValidRequest<SwitchOrganizationForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;

    if !organization_context::switch(user, &session, &input.organization_id).await? {
        laravel::abort!(403, "That Organization does not belong to this account.");
    }

    Ok(Redirect::to("/dashboard/projects"))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "This role cannot change Projects.")
    }
}

fn project_path(project: &ProjectSummary) -> String {
    format!("/dashboard/projects/{}", project.id)
}
