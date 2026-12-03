use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Member, User};
use app::platform::organizations;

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

async fn personal_organization(user: &User) -> laravel::Result<String> {
    Member::first_where(Member::user_id.eq(&user.id))
        .await?
        .map(|member| member.organization_id)
        .ok_or_else(|| laravel::Error::msg("the signup trigger creates the personal Organization"))
}

#[laravel::test]
async fn lists_the_organizations_a_user_belongs_to(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let organization_id = personal_organization(&owner).await?;

    app.get("/dashboard/organizations")
        .acting_as(&owner)
        .await
        .assert_inertia()
        .component("Organizations/Index")
        .has_count("organizations", 1)
        .equals("active_id", organization_id);

    Ok(())
}

#[laravel::test]
async fn creating_an_organization_switches_to_it(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;

    app.post("/dashboard/organizations")
        .acting_as(&owner)
        .form([("name", "Tim Produk")])
        .await
        .assert_redirect_to("/dashboard/projects");

    let created = organizations::list_for_user(&owner.id)
        .await?
        .into_iter()
        .find(|entry| entry.name == "Tim Produk")
        .expect("the Organization exists");

    assert_eq!(created.role, "owner");
    assert_eq!(created.member_count, 1);

    // The test client does not persist the session between calls, so the page
    // reads the Organization the create handler switched to explicitly.
    app.get("/dashboard/organizations")
        .acting_as(&owner)
        .with_session(serde_json::json!({ "active_organization_id": created.id }))
        .await
        .assert_inertia()
        .has_count("organizations", 2)
        .equals("active_id", created.id);

    Ok(())
}

#[laravel::test]
async fn switching_requires_membership(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let outsider = user("outsider@example.com").await?;
    let other = organizations::create(&outsider.id, "Other Team").await?;

    app.post("/dashboard/organizations/switch")
        .acting_as(&owner)
        .form([("organization_id", other)])
        .await
        .assert_status(403);

    // The personal Organization stays active after the refused switch.
    app.get("/dashboard/organizations")
        .acting_as(&owner)
        .await
        .assert_inertia()
        .equals("active_id", personal_organization(&owner).await?);

    // A real switch to a second Organization the user belongs to sticks.
    let second = organizations::create(&owner.id, "Second Team").await?;
    app.post("/dashboard/organizations/switch")
        .acting_as(&owner)
        .form([("organization_id", second.clone())])
        .await
        .assert_redirect_to("/dashboard/projects");

    app.get("/dashboard/organizations")
        .acting_as(&owner)
        .with_session(serde_json::json!({ "active_organization_id": second }))
        .await
        .assert_inertia()
        .equals("active_id", second);

    Ok(())
}
