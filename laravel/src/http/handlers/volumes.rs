use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::organization_context;
use crate::platform::volumes;

#[laravel::input]
#[validate(anyone)]
pub struct CreateVolumeForm {
    #[validate(required)]
    pub mount_path: String,
    pub size_mb: Option<i32>,
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
    input: ValidRequest<CreateVolumeForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    volumes::create_volume(
        &context.organization.id,
        &service_id,
        &user.id,
        &input.mount_path,
        input.size_mb,
    )
    .await?;

    Ok(Redirect::to(format!("/dashboard/services/{service_id}")))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params(service_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    volumes::delete_volume(&context.organization.id, &service_id, &user.id).await?;

    Ok(Redirect::to(format!("/dashboard/services/{service_id}")))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Volume.")
    }
}
