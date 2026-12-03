use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;
use serde_json::json;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::databases;
use crate::platform::organization_context;

#[laravel::input]
#[validate(anyone)]
pub struct CreateDatabaseForm {
    pub engine: Option<String>,
    pub storage_limit_mb: Option<i32>,
}

#[laravel::input]
#[validate(anyone)]
pub struct DeleteDatabaseForm {
    #[validate(required)]
    pub confirmation: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let can_manage = allows(&context.member.role, Capability::Manage);
    let databases = databases::list_organization_databases(&context.organization.id, can_manage).await?;

    Ok(inertia::render(
        "Databases/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            databases,
            can_manage => can_manage,
        },
    ))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
    input: ValidRequest<CreateDatabaseForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    databases::create_project_database(
        &context.organization.id,
        &project_id,
        &user.id,
        input.engine.as_deref(),
        input.storage_limit_mb,
    )
    .await?;

    Ok(Redirect::to(format!("/dashboard/projects/{project_id}")))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
    input: ValidRequest<DeleteDatabaseForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    databases::delete_project_database(&context.organization.id, &project_id, &user.id, &input.confirmation).await?;

    Ok(Redirect::to(format!("/dashboard/projects/{project_id}")))
}

pub async fn rotate(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    databases::rotate_credentials(&context.organization.id, &project_id, &user.id).await?;

    Ok(Redirect::to(format!("/dashboard/projects/{project_id}")))
}

pub async fn reveal(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
) -> laravel::Result<Json<serde_json::Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let password = databases::reveal_password(&context.organization.id, &project_id, &user.id).await?;

    Ok(Json(json!({ "password": password })))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Database.")
    }
}
