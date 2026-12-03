use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::environment_variables;
use crate::platform::organization_context;
use crate::platform::projects;
use crate::platform::services;

#[laravel::input]
#[validate(anyone)]
pub struct VariableForm {
    #[validate(required, max_length(128))]
    pub key: String,
    #[validate(required)]
    pub value: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct UpdateVariableForm {
    pub key: Option<String>,
    pub value: Option<String>,
}

pub async fn index(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let service = services::get(&context.organization.id, &service_id).await?;
    let project = projects::get(&context.organization.id, &service.project_id).await?;
    let (variables, needs_redeploy) = environment_variables::list(&context.organization.id, &service_id).await?;

    Ok(inertia::render(
        "EnvironmentVariables/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            service,
            project,
            variables,
            needs_redeploy => needs_redeploy,
            can_manage => allows(&context.member.role, Capability::Manage),
        },
    ))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
    input: ValidRequest<VariableForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    environment_variables::create_variable(
        &context.organization.id,
        &service_id,
        &user.id,
        &input.key,
        &input.value,
    )
    .await?;

    Ok(Redirect::to(format!(
        "/dashboard/services/{service_id}/environment-variables"
    )))
}

pub async fn update(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, variable_id)): Params<(String, String)>,
    input: ValidRequest<UpdateVariableForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    environment_variables::update_variable(
        &context.organization.id,
        &service_id,
        &user.id,
        &variable_id,
        input.key.as_deref(),
        input.value.as_deref(),
    )
    .await?;

    Ok(Redirect::to(format!(
        "/dashboard/services/{service_id}/environment-variables"
    )))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, variable_id)): Params<(String, String)>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    environment_variables::delete_variable(&context.organization.id, &service_id, &user.id, &variable_id).await?;

    Ok(Redirect::to(format!(
        "/dashboard/services/{service_id}/environment-variables"
    )))
}

pub async fn reveal(
    user: Authenticated<User>,
    session: Session,
    Params((service_id, variable_id)): Params<(String, String)>,
) -> laravel::Result<Json<serde_json::Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let (key, value) =
        environment_variables::reveal(&context.organization.id, &service_id, &user.id, &variable_id).await?;

    Ok(Json(
        serde_json::json!({ "data": { "id": variable_id, "key": key, "value": value } }),
    ))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Environment Variable.")
    }
}
