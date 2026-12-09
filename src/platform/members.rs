use laravel::db::{self, col};
use laravel::prelude::*;
use serde::Serialize;

use crate::models::Member;
use crate::platform::audit;

#[derive(Clone, Debug, Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MemberSummary {
    pub id: String,
    #[db(rename = "userId")]
    pub user_id: String,
    pub role: String,
    #[db(rename = "createdAt")]
    pub created_at: laravel::time::Timestamp,
    pub name: String,
    pub email: String,
}

pub fn roles(role: &str) -> Vec<&str> {
    role.split(',').map(str::trim).filter(|r| !r.is_empty()).collect()
}

pub fn has_role(role: &str, expected: &str) -> bool {
    roles(role).iter().any(|entry| entry.eq_ignore_ascii_case(expected))
}

pub async fn list(organization_id: &str) -> laravel::Result<Vec<MemberSummary>> {
    db::query!(
        r#"SELECT m."id", m."userId", m."role", m."createdAt", u."name", u."email"
           FROM "member" m JOIN "user" u ON u."id" = m."userId"
           WHERE m."organizationId" = {organization_id}
           ORDER BY m."createdAt", u."email""#
    )
    .select_as::<MemberSummary>()
    .await
}

async fn member_in_org(organization_id: &str, member_id: &str) -> laravel::Result<Option<Member>> {
    Member::query()
        .filter(Member::organization_id.eq(organization_id))
        .filter(Member::id.eq(member_id))
        .first()
        .await
}

pub async fn update_role(
    organization_id: &str,
    actor_user_id: &str,
    member_id: &str,
    role: &str,
) -> laravel::Result<MemberSummary> {
    let role = role.trim().to_lowercase();
    if role != "admin" && role != "member" {
        laravel::abort!(422, "The role must be admin or member.");
    }

    let mut member = member_in_org(organization_id, member_id).await?.or_abort(404)?;

    if has_role(&member.role, "owner") {
        laravel::abort!(403, "The owner's role cannot be changed.");
    }

    laravel::model::update!(member { role: role.clone() }).await?;

    audit::record(
        "member.role_changed",
        organization_id,
        Some(actor_user_id),
        Some(&member.user_id),
        serde_json::json!({ "memberId": member_id, "role": role }),
    )
    .await?;

    let summary = db::query!(
        r#"SELECT m."id", m."userId", m."role", m."createdAt", u."name", u."email"
           FROM "member" m JOIN "user" u ON u."id" = m."userId"
           WHERE m."id" = {member_id}"#
    )
    .select_one_as::<MemberSummary>()
    .await?
    .or_abort(404)?;

    Ok(summary)
}

pub async fn remove(organization_id: &str, actor_user_id: &str, member_id: &str) -> laravel::Result<()> {
    let member = member_in_org(organization_id, member_id).await?.or_abort(404)?;

    if has_role(&member.role, "owner") {
        laravel::abort!(403, "The owner cannot be removed from the Organization.");
    }

    db::table("member").filter(col("id").eq(member_id)).delete().await?;

    audit::record(
        "member.removed",
        organization_id,
        Some(actor_user_id),
        Some(&member.user_id),
        serde_json::json!({ "memberId": member_id }),
    )
    .await?;

    Ok(())
}
