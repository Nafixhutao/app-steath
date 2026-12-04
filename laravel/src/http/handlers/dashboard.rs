use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::User;
use crate::platform::capabilities::{Capability, allows};
use crate::platform::{deployments, organization_context, projects, usage};

#[laravel::auth::page(home)]
pub async fn show(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let usage = usage::organization_usage(&context.organization.id).await?;
    let projects = projects::list(&context.organization.id).await?;
    let recent_deployments = deployments::recent_for_organization(&context.organization.id, 6).await?;

    Ok(inertia::render(
        "Dashboard",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            usage,
            projects,
            recent_deployments,
            can_manage => allows(&context.member.role, Capability::Manage),
        },
    ))
}
