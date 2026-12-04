use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::validation::ValidRequest;
use serde_json::json;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::organization_context;
use crate::platform::storage;

#[laravel::input]
#[validate(anyone)]
pub struct CreateBucketForm {
    #[validate(required)]
    pub name: String,
    pub public: Option<String>,
    pub quota_mb: Option<i32>,
}

#[laravel::input]
#[validate(anyone)]
pub struct DeleteBucketForm {
    #[validate(required)]
    pub confirmation: String,
}

pub async fn store(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
    input: ValidRequest<CreateBucketForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    storage::create_bucket(
        &context.organization.id,
        &project_id,
        &user.id,
        &input.name,
        input.public.is_some(),
        input.quota_mb,
    )
    .await?;

    Ok(Redirect::to(format!("/dashboard/projects/{project_id}")))
}

pub async fn destroy(
    user: Authenticated<User>,
    session: Session,
    Params((project_id, bucket_id)): Params<(String, String)>,
    input: ValidRequest<DeleteBucketForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    storage::delete_bucket(
        &context.organization.id,
        &project_id,
        &bucket_id,
        &user.id,
        &input.confirmation,
    )
    .await?;

    Ok(Redirect::to(format!("/dashboard/projects/{project_id}")))
}

pub async fn reveal(
    user: Authenticated<User>,
    session: Session,
    Params((project_id, bucket_id)): Params<(String, String)>,
) -> laravel::Result<Json<serde_json::Value>> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let secret = storage::reveal_secret(&context.organization.id, &project_id, &bucket_id, &user.id).await?;

    Ok(Json(json!({
        "accessKey": secret.access_key,
        "secretKey": secret.secret_key,
    })))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Object Storage.")
    }
}
