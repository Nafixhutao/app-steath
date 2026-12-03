use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::User;
use crate::platform::organization_context;
use crate::platform::organizations;

#[laravel::input]
#[validate(anyone)]
pub struct CreateOrganizationForm {
    #[validate(required)]
    pub name: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let organizations = organizations::list_for_user(&user.id).await?;

    Ok(inertia::render(
        "Organizations/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            organizations,
            active_id => &context.organization.id,
        },
    ))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    input: ValidRequest<CreateOrganizationForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    // Creating an Organization is how a user recovers from belonging to none,
    // so this route does not require an active one first.
    let created = organizations::create(&user.id, &input.name).await?;
    organization_context::switch(user, &session, &created).await?;

    Ok(Redirect::to("/dashboard/projects"))
}
