use laravel::auth::Authenticated;
use laravel::db;
use laravel::inertia::{self, Page, props};

use crate::models::{Member, Organization, User};

#[laravel::auth::page(home)]
pub async fn show(user: Authenticated<User>) -> laravel::Result<Page> {
    let memberships = Member::query().filter(Member::user_id.eq(&user.id)).get().await?;

    let organization_ids = memberships
        .iter()
        .map(|member| member.organization_id.clone())
        .collect::<Vec<_>>();

    let organizations = Organization::query()
        .filter(Organization::id.is_in(organization_ids))
        .order_by(Organization::name)
        .get()
        .await?;

    let counts = serde_json::json!({
        "projects": db::table("project").count().await?,
        "services": db::table("service").count().await?,
        "deployments": db::table("deployment").count().await?,
    });

    Ok(inertia::render(
        "Dashboard",
        props! { user => &*user, organizations, memberships, counts },
    ))
}
