use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Member, User};

async fn user(email: &str) -> laravel::Result<User> {
    create!(User {
        id: laravel::str::uuid().to_string(),
        name: email.split('@').next().unwrap_or("User"),
        email: email.to_string(),
        username: Some(email.replace(['@', '.'], "-")),
        display_username: None,
        image: None,
        platform_admin: false,
        password: Some(hash::make("secret123").await?),
        remember_token: None,
    })
    .await
}

async fn invite(owner: &User, user: &User, role: &str) -> laravel::Result<(Member, String)> {
    let member = Member::first_where(Member::user_id.eq(&owner.id))
        .await?
        .expect("the trigger creates the owner membership");

    let organization_id = member.organization_id.clone();
    let invited = create!(Member {
        id: laravel::str::uuid().to_string(),
        organization_id: organization_id.clone(),
        user_id: user.id.clone(),
        role: role.to_string(),
        created_at: laravel::time::Timestamp::now(),
    })
    .await?;

    Ok((invited, organization_id))
}

#[laravel::test]
async fn lists_members_and_changes_a_member_role(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let teammate = user("teammate@example.com").await?;
    let (membership, organization_id) = invite(&owner, &teammate, "member").await?;
    let session = serde_json::json!({ "active_organization_id": organization_id });

    app.get("/dashboard/members")
        .acting_as(&owner)
        .await
        .assert_inertia()
        .component("Members/Index")
        .has_count("members", 2);

    app.patch(format!("/dashboard/members/{}", membership.id))
        .acting_as(&owner)
        .form([("role", "admin")])
        .await
        .assert_redirect_to("/dashboard/members");

    let membership = Member::find(membership.id).await?.expect("the membership still exists");
    assert_eq!(membership.role, "admin");

    // An admin may manage members but may not promote or demote the owner.
    let owner_membership = Member::first_where(Member::user_id.eq(&owner.id))
        .await?
        .expect("the owner membership exists");

    app.patch(format!("/dashboard/members/{}", owner_membership.id))
        .acting_as(&teammate)
        .with_session(session)
        .form([("role", "member")])
        .await
        .assert_status(403);

    Ok(())
}

#[laravel::test]
async fn a_plain_member_cannot_manage_members(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let teammate = user("teammate@example.com").await?;
    let (membership, organization_id) = invite(&owner, &teammate, "member").await?;
    let session = serde_json::json!({ "active_organization_id": organization_id });

    app.patch(format!("/dashboard/members/{}", membership.id))
        .acting_as(&teammate)
        .with_session(session.clone())
        .form([("role", "admin")])
        .await
        .assert_status(403);

    app.delete(format!("/dashboard/members/{}", membership.id))
        .acting_as(&teammate)
        .with_session(session)
        .await
        .assert_status(403);

    Ok(())
}

#[laravel::test]
async fn removes_a_member_but_never_the_owner(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let teammate = user("teammate@example.com").await?;
    let (membership, _) = invite(&owner, &teammate, "member").await?;

    let owner_membership = Member::first_where(Member::user_id.eq(&owner.id))
        .await?
        .expect("the owner membership exists");

    app.delete(format!("/dashboard/members/{}", owner_membership.id))
        .acting_as(&owner)
        .await
        .assert_status(403);

    app.delete(format!("/dashboard/members/{}", membership.id))
        .acting_as(&owner)
        .await
        .assert_redirect_to("/dashboard/members");

    assert!(Member::find(membership.id).await?.is_none());

    Ok(())
}

#[laravel::test]
async fn usage_reports_counts_and_limits(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;

    app.post("/dashboard/projects")
        .acting_as(&owner)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    app.get("/dashboard/usage")
        .acting_as(&owner)
        .await
        .assert_inertia()
        .component("Usage/Index")
        .equals("usage.counts.projects.used", 1)
        .equals("usage.counts.services.used", 0)
        .has_count("usage.projects", 1);

    Ok(())
}
