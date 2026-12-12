use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{EnvironmentVariable, Member, Project, Service, User};

async fn owner(email: &str) -> laravel::Result<User> {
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

async fn service_for(app: &Application, user: &User) -> laravel::Result<(String, String)> {
    let member = Member::first_where(Member::user_id.eq(&user.id))
        .await?
        .expect("the trigger creates a membership");

    app.post("/dashboard/projects")
        .acting_as(user)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    let project = Project::first_where(Project::organization_id.eq(&member.organization_id))
        .await?
        .expect("the Project exists");

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(user)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");

    Ok((project.id, service.id))
}

#[laravel::test]
async fn masks_values_and_reveals_only_on_request(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let (_, service_id) = service_for(&app, &owner).await?;

    let page = app
        .get(format!("/dashboard/services/{service_id}/environment-variables"))
        .acting_as(&owner)
        .await;
    page.assert_inertia()
        .component("EnvironmentVariables/Index")
        .has_count("variables", 0);

    app.post(format!("/dashboard/services/{service_id}/environment-variables"))
        .acting_as(&owner)
        .from(&format!("/dashboard/services/{service_id}/environment-variables"))
        .form([("key", "API_TOKEN"), ("value", "rahasia-sekali")])
        .await
        .assert_redirect_back();

    let variable = EnvironmentVariable::first_where(EnvironmentVariable::service_id.eq(&service_id))
        .await?
        .expect("the variable exists");

    assert!(!variable.value_ciphertext.contains("rahasia-sekali"));
    assert!(variable.value_ciphertext.starts_with("v1."));

    app.get(format!("/dashboard/services/{service_id}/environment-variables"))
        .acting_as(&owner)
        .await
        .assert_inertia()
        .component("EnvironmentVariables/Index")
        .has_count("variables", 1)
        .missing("variables.0.valueCiphertext");

    let revealed = app
        .post(format!(
            "/dashboard/services/{service_id}/environment-variables/{}/reveal",
            variable.id
        ))
        .acting_as(&owner)
        .await;
    revealed.assert_status(200);
    assert_eq!(revealed.json()["data"]["value"].as_str(), Some("rahasia-sekali"));

    Ok(())
}

#[laravel::test]
async fn rejects_reserved_and_duplicate_keys_and_updates_values(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let (_, service_id) = service_for(&app, &owner).await?;
    let path = format!("/dashboard/services/{service_id}/environment-variables");

    app.post(path.clone())
        .acting_as(&owner)
        .from(&path)
        .form([("key", "DATABASE_URL"), ("value", "postgres://x")])
        .await
        .assert_status(422);

    app.post(path.clone())
        .acting_as(&owner)
        .from(&path)
        .form([("key", "STEALTH_SECRET"), ("value", "x")])
        .await
        .assert_status(422);

    app.post(path.clone())
        .acting_as(&owner)
        .from(&path)
        .form([("key", "API_TOKEN"), ("value", "first")])
        .await
        .assert_redirect_back();

    app.post(path.clone())
        .acting_as(&owner)
        .from(&path)
        .form([("key", "API_TOKEN"), ("value", "second")])
        .await
        .assert_status(409);

    let variable = EnvironmentVariable::first_where(EnvironmentVariable::key.eq("API_TOKEN"))
        .await?
        .expect("the variable exists");

    app.patch(format!("{path}/{}", variable.id))
        .acting_as(&owner)
        .from(&path)
        .form([("value", "third")])
        .await
        .assert_redirect_back();

    let variable = EnvironmentVariable::find(variable.id)
        .await?
        .expect("the variable still exists");

    assert_ne!(variable.value_ciphertext, "");

    let revealed = app
        .post(format!("{path}/{}/reveal", variable.id))
        .acting_as(&owner)
        .await;
    revealed.assert_status(200);
    assert_eq!(revealed.json()["data"]["value"].as_str(), Some("third"));

    app.delete(format!("{path}/{}", variable.id))
        .acting_as(&owner)
        .from(&path)
        .await
        .assert_redirect_back();

    assert!(
        EnvironmentVariable::first_where(EnvironmentVariable::service_id.eq(&service_id))
            .await?
            .is_none()
    );

    Ok(())
}
