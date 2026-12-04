use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::{Node, Project, StorageBucket, User};
use app::platform::secrets;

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

async fn node() -> laravel::Result<Node> {
    create!(Node {
        id: laravel::str::uuid().to_string(),
        name: "node-1",
        base_url: "http://agent:8081".to_owned(),
        token_hash: "hash".to_owned(),
        status: "healthy".to_owned(),
        last_seen_at: Some(laravel::time::Timestamp::now()),
        capacity: json!({}),
    })
    .await
}

async fn project(app: &Application, user: &User) -> laravel::Result<Project> {
    app.post("/dashboard/projects")
        .acting_as(user)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    let user_id = &user.id;
    let organization_id = laravel::db::query!(r#"SELECT "organizationId" FROM "member" WHERE "userId" = {user_id}"#)
        .scalar::<String>()
        .await?
        .unwrap_or_default();

    Project::first_where(Project::organization_id.eq(&organization_id))
        .await?
        .ok_or_else(|| laravel::Error::msg("the Project exists"))
}

fn agent() -> client::HttpFake {
    client::fake().with("*", |request: &client::Request| {
        if request.method().as_str() == "DELETE" {
            json!({ "bucketId": "ignored", "removed": true })
        } else {
            json!({
                "status": "ready",
                "healthy": true,
                "public": false,
                "usageMb": 0,
                "quotaMb": 1024
            })
        }
    })
}

#[laravel::test]
async fn creates_a_ready_bucket_with_a_sealed_secret(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = agent();

    app.post(format!("/dashboard/projects/{}/storage", project.id))
        .acting_as(&owner)
        .form([("name", "assets"), ("quota_mb", "512")])
        .await
        .assert_status(302);

    let bucket = StorageBucket::first_where(StorageBucket::project_id.eq(&project.id))
        .await?
        .expect("the Bucket exists");
    assert_eq!(bucket.name, "assets");
    assert_eq!(bucket.quota_mb, 512);
    assert_eq!(bucket.status, "ready");
    assert!(bucket.object_name.starts_with("sb-"));
    assert_eq!(secrets::decrypt(&bucket.encrypted_secret_key)?.len(), 64);

    Ok(())
}

#[laravel::test]
async fn removes_the_row_when_the_agent_cannot_provision(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = client::fake().with("*", |_request: &client::Request| json!({ "error": "down" }));

    app.post(format!("/dashboard/projects/{}/storage", project.id))
        .acting_as(&owner)
        .form([("name", "assets")])
        .await
        .assert_status(502);

    assert!(
        StorageBucket::first_where(StorageBucket::project_id.eq(&project.id))
            .await?
            .is_none()
    );

    Ok(())
}

#[laravel::test]
async fn rejects_a_fourth_bucket_in_a_project(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = agent();

    for name in ["assets", "media", "backups"] {
        app.post(format!("/dashboard/projects/{}/storage", project.id))
            .acting_as(&owner)
            .form([("name", name)])
            .await
            .assert_status(302);
    }

    app.post(format!("/dashboard/projects/{}/storage", project.id))
        .acting_as(&owner)
        .form([("name", "extra")])
        .await
        .assert_status(409);

    Ok(())
}

#[laravel::test]
async fn rejects_names_that_are_not_dns_compatible(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = agent();

    app.post(format!("/dashboard/projects/{}/storage", project.id))
        .acting_as(&owner)
        .form([("name", "Assets_Bucket")])
        .await
        .assert_status(422);

    assert!(
        StorageBucket::first_where(StorageBucket::project_id.eq(&project.id))
            .await?
            .is_none()
    );

    Ok(())
}

#[laravel::test]
async fn reveals_the_secret_and_deletes_after_matching_the_name(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = agent();

    app.post(format!("/dashboard/projects/{}/storage", project.id))
        .acting_as(&owner)
        .form([("name", "assets")])
        .await
        .assert_status(302);

    let bucket = StorageBucket::first_where(StorageBucket::project_id.eq(&project.id))
        .await?
        .expect("the Bucket exists");

    app.get(format!(
        "/dashboard/projects/{}/storage/{}/secret",
        project.id, bucket.id
    ))
    .acting_as(&owner)
    .await
    .assert_ok();

    app.delete(format!("/dashboard/projects/{}/storage/{}", project.id, bucket.id))
        .acting_as(&owner)
        .form([("confirmation", "wrong")])
        .await
        .assert_status(422);

    app.delete(format!("/dashboard/projects/{}/storage/{}", project.id, bucket.id))
        .acting_as(&owner)
        .form([("confirmation", "assets")])
        .await
        .assert_status(302);

    assert!(
        StorageBucket::first_where(StorageBucket::project_id.eq(&project.id))
            .await?
            .is_none()
    );

    Ok(())
}
