use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::invitations;
use crate::platform::members;
use crate::platform::organization_context;

#[laravel::input]
#[validate(anyone)]
pub struct RoleForm {
    #[validate(required)]
    pub role: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let members = members::list(&context.organization.id).await?;
    let invitations = invitations::list(&context.organization.id).await?;

    Ok(inertia::render(
        "Members/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            members,
            invitations,
            can_manage => allows(&context.member.role, Capability::Manage),
            is_owner => allows(&context.member.role, Capability::Owner),
        },
    ))
}

pub async fn update(
    user: Authenticated<User>,
    session: Session,
    Params(member_id): Params<String>,
    input: ValidRequest<RoleForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    members::update_role(&context.organization.id, &user.id, &member_id, &input.role).await?;

    Ok(Redirect::to("/dashboard/members"))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(member_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;

    if !allows(&context.member.role, Capability::Owner) {
        laravel::abort!(403, "Hanya owner yang boleh mengeluarkan anggota.");
    }

    members::remove(&context.organization.id, &user.id, &member_id).await?;

    Ok(Redirect::to("/dashboard/members"))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah anggota.")
    }
}
