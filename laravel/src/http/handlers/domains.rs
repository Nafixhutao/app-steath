use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::custom_domains;
use crate::platform::organization_context;
use crate::platform::services;

#[laravel::input]
#[validate(anyone)]
pub struct AddDomainForm {
    pub service_id: Option<String>,
    #[validate(required)]
    pub hostname: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct AddDomainForServiceForm {
    #[validate(required)]
    pub service_id: String,
    #[validate(required)]
    pub hostname: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let can_manage = allows(&context.member.role, Capability::Manage);
    let domains = custom_domains::list_organization_custom_domains(&context.organization.id).await?;
    let services = services::list_all(&context.organization.id).await?;

    Ok(inertia::render(
        "Domains/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            domains,
            services,
            can_manage => can_manage,
        },
    ))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
    input: ValidRequest<AddDomainForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    custom_domains::add_domain(&context.organization.id, &service_id, &user.id, &input.hostname).await?;

    Ok(Redirect::to("/dashboard/domains"))
}

pub async fn store_organization(
    user: Authenticated<User>,
    session: Session,
    input: ValidRequest<AddDomainForServiceForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    custom_domains::add_domain(&context.organization.id, &input.service_id, &user.id, &input.hostname).await?;

    Ok(Redirect::to("/dashboard/domains"))
}

pub async fn verify(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    custom_domains::verify_domain(&context.organization.id, &service_id, &user.id).await?;

    Ok(Redirect::to("/dashboard/domains"))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    custom_domains::delete_domain(&context.organization.id, &service_id, &user.id).await?;

    Ok(Redirect::to("/dashboard/domains"))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Custom Domain.")
    }
}
