use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::User;
use crate::platform::backups;
use crate::platform::capabilities::{Capability, allows};
use crate::platform::organization_context;
use crate::platform::restores;

#[laravel::input]
#[validate(anyone)]
pub struct RestoreForm {
    #[validate(required)]
    pub confirmation: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let board = backups::list_backups(&context.organization.id).await?;
    let restores = backups::list_restores(&context.organization.id).await?;

    Ok(inertia::render(
        "Backups/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            backups => board.backups,
            storage_provider => board.storage_provider,
            restores => restores.restores,
            can_manage => allows(&context.member.role, Capability::Manage),
        },
    ))
}

pub async fn restore(
    user: Authenticated<User>,
    session: Session,
    Params(backup_id): Params<String>,
    input: ValidRequest<RestoreForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    if !allows(&context.member.role, Capability::Manage) {
        laravel::abort!(403, "Role ini tidak boleh memulihkan Backup.");
    }

    restores::create_restore(&context.organization.id, &user.id, &backup_id, &input.confirmation).await?;

    Ok(Redirect::to("/dashboard/backups"))
}
