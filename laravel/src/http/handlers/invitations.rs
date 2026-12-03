use laravel::auth::{Auth, Authenticated};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::invitations;
use crate::platform::organization_context;

#[laravel::input]
#[validate(anyone)]
pub struct InviteForm {
    #[validate(required, email)]
    pub email: String,
    pub role: Option<String>,
}

pub async fn show(auth: Auth<User>, Params(invitation_id): Params<String>) -> laravel::Result<Page> {
    let invitation = invitations::view(&invitation_id).await?;
    let user = auth.user().await?;
    let email_matches = user
        .as_ref()
        .map(|user| user.email.eq_ignore_ascii_case(&invitation.email))
        .unwrap_or(false);

    Ok(inertia::render(
        "Invitations/Show",
        props! {
            invitation,
            signed_in => user.is_some(),
            email_matches => email_matches,
        },
    ))
}

pub async fn accept(
    user: Authenticated<User>,
    session: Session,
    Params(invitation_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let (organization_id, _) = invitations::accept(&invitation_id, user).await?;
    organization_context::switch(user, &session, &organization_id).await?;

    Ok(Redirect::to("/dashboard"))
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    input: ValidRequest<InviteForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    invitations::create_invitation(&context.organization.id, &user.id, &input.email, input.role.as_deref()).await?;

    Ok(Redirect::to("/dashboard/members"))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(invitation_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    invitations::cancel(&context.organization.id, &invitation_id, &user.id).await?;

    Ok(Redirect::to("/dashboard/members"))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengundang anggota.")
    }
}
