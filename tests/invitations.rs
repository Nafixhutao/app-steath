use laravel::db;
use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Invitation, Member, User};

async fn user(email: &str) -> laravel::Result<User> {
    create!(User {
        id: laravel::str::uuid().to_string(),
        name: email.split('@').next().unwrap_or("User").to_owned(),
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

async fn organization_id(user: &User) -> laravel::Result<String> {
    Member::first_where(Member::user_id.eq(&user.id))
        .await?
        .map(|member| member.organization_id)
        .ok_or_else(|| laravel::Error::msg("the membership exists"))
}

async fn invite(app: &Application, owner: &User, email: &str) -> laravel::Result<Invitation> {
    app.post("/dashboard/members/invite")
        .acting_as(owner)
        .form([("email", email), ("role", "admin")])
        .await
        .assert_status(302);

    Invitation::first_where(Invitation::email.eq(email.to_lowercase()))
        .await?
        .ok_or_else(|| laravel::Error::msg("the invitation exists"))
}

#[laravel::test]
async fn invites_an_email_and_shows_it_in_the_member_list(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let invitation = invite(&app, &owner, "Teammate@Example.com").await?;

    assert_eq!(invitation.email, "teammate@example.com");
    assert_eq!(invitation.role.as_deref(), Some("admin"));
    assert_eq!(invitation.status, "pending");

    app.get("/dashboard/members")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Members/Index")
        .has_count("invitations", 1);

    Ok(())
}

#[laravel::test]
async fn rejects_inviting_an_existing_member_or_a_duplicate(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let member = user("member@example.com").await?;
    let organization_id = organization_id(&owner).await?;
    let organization_id_for_member = organization_id.clone();

    create!(Member {
        id: laravel::str::uuid().to_string(),
        organization_id: organization_id_for_member,
        user_id: member.id.clone(),
        role: "member".to_owned(),
    })
    .await?;

    app.post("/dashboard/members/invite")
        .acting_as(&owner)
        .form([("email", "member@example.com")])
        .await
        .assert_status(409);

    invite(&app, &owner, "new@example.com").await?;

    app.post("/dashboard/members/invite")
        .acting_as(&owner)
        .form([("email", "new@example.com")])
        .await
        .assert_status(409);

    let _ = organization_id;
    Ok(())
}

#[laravel::test]
async fn accepts_the_invitation_for_the_matching_email(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let invitee = user("invitee@example.com").await?;

    let invitation = invite(&app, &owner, "invitee@example.com").await?;

    app.get(format!("/invite/{}", invitation.id))
        .acting_as(&invitee)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Invitations/Show")
        .equals("email_matches", true);

    app.post(format!("/invite/{}/accept", invitation.id))
        .acting_as(&invitee)
        .await
        .assert_status(302);

    let owner_organization = organization_id(&owner).await?;
    let invitee_id = invitee.id.clone();
    let role = db::query!(
        r#"SELECT "role" FROM "member" WHERE "userId" = {invitee_id} AND "organizationId" = {owner_organization}"#
    )
    .scalar::<String>()
    .await?
    .expect("the new membership exists");
    assert_eq!(role, "admin");
    assert_eq!(
        Invitation::find(invitation.id)
            .await?
            .expect("the invitation exists")
            .status,
        "accepted"
    );

    Ok(())
}

#[laravel::test]
async fn refuses_an_invitation_for_another_email(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let other = user("other@example.com").await?;
    let invitation = invite(&app, &owner, "invitee@example.com").await?;

    app.post(format!("/invite/{}/accept", invitation.id))
        .acting_as(&other)
        .await
        .assert_status(403);

    let organization_id = organization_id(&owner).await?;
    let other_id = other.id.clone();
    assert!(
        db::query!(r#"SELECT 1 FROM "member" WHERE "userId" = {other_id} AND "organizationId" = {organization_id}"#)
            .scalar::<i32>()
            .await?
            .is_none()
    );

    Ok(())
}

#[laravel::test]
async fn cancels_a_pending_invitation(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let invitation = invite(&app, &owner, "invitee@example.com").await?;

    app.delete(format!("/dashboard/members/invitations/{}", invitation.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    assert!(Invitation::find(invitation.id).await?.is_none());

    Ok(())
}

#[laravel::test]
async fn returns_conflict_if_accepting_user_is_already_a_member(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let invitee = user("invitee@example.com").await?;
    let invitation = invite(&app, &owner, "invitee@example.com").await?;
    let organization_id = organization_id(&owner).await?;

    create!(app::models::Member {
        id: laravel::str::uuid().to_string(),
        organization_id,
        user_id: invitee.id.clone(),
        role: "member".to_owned(),
    })
    .await?;

    app.post(format!("/invite/{}/accept", invitation.id))
        .acting_as(&invitee)
        .await
        .assert_status(409);

    Ok(())
}
