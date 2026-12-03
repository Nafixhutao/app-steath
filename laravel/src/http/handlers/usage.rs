use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::User;
use crate::platform::organization_context;
use crate::platform::usage;

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let usage = usage::organization_usage(&context.organization.id).await?;

    Ok(inertia::render(
        "Usage/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            usage,
        },
    ))
}
