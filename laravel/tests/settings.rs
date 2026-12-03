use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Member, Organization, User};

async fn user(email: &str) -> laravel::Result<User> {
    create!(User {
        id: laravel::str::uuid().to_string(),
        name: "Taylor",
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

async fn organization_of(user: &User) -> laravel::Result<Organization> {
    let member = Member::first_where(Member::user_id.eq(&user.id))
        .await?
        .expect("the membership exists");

    Organization::find(&member.organization_id)
        .await?
        .ok_or_else(|| laravel::Error::msg("the Organization exists"))
}

#[laravel::test]
async fn renames_the_active_organization(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let organization = organization_of(&owner).await?;

    app.get("/dashboard/settings")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Settings/Index");

    app.post("/dashboard/settings/organization")
        .acting_as(&owner)
        .form([("name", "  Acme Cloud  ")])
        .await
        .assert_status(302);

    assert_eq!(
        Organization::find(&organization.id)
            .await?
            .expect("the Organization exists")
            .name,
        "Acme Cloud"
    );

    Ok(())
}

#[laravel::test]
async fn rejects_an_empty_organization_name(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let organization = organization_of(&owner).await?;

    app.post("/dashboard/settings/organization")
        .acting_as(&owner)
        .form([("name", "   ")])
        .await
        .assert_status(302);

    assert_eq!(
        Organization::find(&organization.id)
            .await?
            .expect("the Organization exists")
            .name,
        organization.name
    );

    Ok(())
}

#[laravel::test]
async fn a_member_cannot_rename_or_delete_the_organization(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let member = user("member@example.com").await?;
    let organization = organization_of(&owner).await?;

    create!(Member {
        id: laravel::str::uuid().to_string(),
        organization_id: organization.id.clone(),
        user_id: member.id.clone(),
        role: "member".to_owned(),
    })
    .await?;

    app.post("/dashboard/settings/organization")
        .acting_as(&member)
        .with_session(serde_json::json!({ "active_organization_id": organization.id }))
        .form([("name", "Hijacked")])
        .await
        .assert_status(403);

    app.post("/dashboard/settings/organization/delete")
        .acting_as(&member)
        .with_session(serde_json::json!({ "active_organization_id": organization.id }))
        .form([("confirmation", organization.name.as_str())])
        .await
        .assert_status(403);

    Ok(())
}

#[laravel::test]
async fn deletes_the_organization_only_after_matching_its_name(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let organization = organization_of(&owner).await?;

    app.post("/dashboard/settings/organization/delete")
        .acting_as(&owner)
        .form([("confirmation", "wrong")])
        .await
        .assert_status(422);

    assert!(Organization::find(&organization.id).await?.is_some());

    app.post("/dashboard/settings/organization/delete")
        .acting_as(&owner)
        .form([("confirmation", organization.name.as_str())])
        .await
        .assert_status(302);

    assert!(Organization::find(&organization.id).await?.is_none());

    Ok(())
}
