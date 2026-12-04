use laravel::auth::Authenticated;
use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::organization_context;
use crate::platform::organizations;
use crate::platform::quota::Quotas;

#[laravel::input]
#[validate(anyone)]
pub struct RenameOrganizationForm {
    #[validate(required)]
    pub name: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct DeleteOrganizationForm {
    #[validate(required)]
    pub confirmation: String,
}

pub async fn index(user: Authenticated<User>, session: Session) -> laravel::Result<Page> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    let organization_id = &context.organization.id;

    let projects =
        db::query!(r#"SELECT count(*) AS "count" FROM "project" WHERE "organizationId" = {organization_id}"#)
            .scalar::<i64>()
            .await?
            .unwrap_or(0);

    let services = db::query!(
        r#"SELECT count(*) AS "count" FROM "service" s
           JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id}
             AND s."previewOfServiceId" IS NULL"#
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);

    let databases = db::query!(
        r#"SELECT count(*) AS "count" FROM "database" d
           JOIN "project" p ON p."id" = d."projectId"
           WHERE p."organizationId" = {organization_id}"#
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);

    let buckets = db::query!(
        r#"SELECT count(*) AS "count" FROM "storage_bucket" b
           JOIN "project" p ON p."id" = b."projectId"
           WHERE p."organizationId" = {organization_id}"#
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);

    Ok(inertia::render(
        "Settings/Index",
        props! {
            user => user,
            organization => &context.organization,
            member => &context.member,
            counts => serde_json::json!({
                "projects": projects,
                "services": services,
                "databases": databases,
                "buckets": buckets,
            }),
            limits => serde_json::json!({
                "projects": Quotas::PROJECTS_PER_ORGANIZATION,
                "services": Quotas::SERVICES_PER_ORGANIZATION,
                "databasesPerProject": Quotas::DATABASES_PER_PROJECT,
                "bucketsPerProject": Quotas::BUCKETS_PER_PROJECT,
            }),
            can_manage => allows(&context.member.role, Capability::Manage),
            can_delete => allows(&context.member.role, Capability::Owner),
        },
    ))
}

pub async fn rename(
    user: Authenticated<User>,
    session: Session,
    input: ValidRequest<RenameOrganizationForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    organizations::rename(&context.organization.id, &input.name).await?;

    Ok(Redirect::to("/dashboard/settings"))
}

pub async fn delete(
    user: Authenticated<User>,
    session: Session,
    input: ValidRequest<DeleteOrganizationForm>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    if !allows(&context.member.role, Capability::Owner) {
        laravel::abort!(403, "Hanya owner yang bisa menghapus Organization.");
    }

    organizations::delete(&context.organization.id, &user.id, &input.confirmation).await?;

    session.forget("active_organization_id");

    Ok(Redirect::to("/dashboard"))
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh mengubah Organization.")
    }
}
