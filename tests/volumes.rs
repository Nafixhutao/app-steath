use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::{Node, Project, Service, User, Volume};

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

async fn service(app: &Application, user: &User) -> laravel::Result<Service> {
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

    let project = Project::first_where(Project::organization_id.eq(&organization_id))
        .await?
        .expect("the Project exists");

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(user)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .ok_or_else(|| laravel::Error::msg("the Service exists"))
}

fn agent() -> client::HttpFake {
    client::fake().with("*", |request: &client::Request| {
        if request.method().as_str() == "DELETE" {
            json!({ "name": "ignored", "removed": true })
        } else {
            json!({ "name": "ignored", "sizeMb": 1024, "usageMb": 0, "exists": false })
        }
    })
}

#[laravel::test]
async fn records_a_volume_and_bumps_the_revision(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let service = service(&app, &owner).await?;
    let revision = service.env_revision;

    app.post(format!("/dashboard/services/{}/volume", service.id))
        .acting_as(&owner)
        .form([("mount_path", "/data/"), ("size_mb", "512")])
        .await
        .assert_status(302);

    let volume = Volume::first_where(Volume::service_id.eq(&service.id))
        .await?
        .expect("the Volume exists");
    assert_eq!(volume.mount_path, "/data");
    assert_eq!(volume.size_mb, 512);
    assert_eq!(volume.docker_volume_name, format!("stealth-vol-{}", service.id));
    assert!(
        Service::find(service.id.clone())
            .await?
            .expect("the Service exists")
            .env_revision
            > revision
    );

    Ok(())
}

#[laravel::test]
async fn rejects_a_second_volume_and_a_path_that_escapes_the_root(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let service = service(&app, &owner).await?;

    for path in ["/data/../etc", "relative", "/", "/data/$HOME"] {
        app.post(format!("/dashboard/services/{}/volume", service.id))
            .acting_as(&owner)
            .form([("mount_path", path)])
            .await
            .assert_status(422);
    }

    app.post(format!("/dashboard/services/{}/volume", service.id))
        .acting_as(&owner)
        .form([("mount_path", "/data")])
        .await
        .assert_status(302);

    app.post(format!("/dashboard/services/{}/volume", service.id))
        .acting_as(&owner)
        .form([("mount_path", "/other")])
        .await
        .assert_status(409);

    assert_eq!(
        Volume::query()
            .filter(Volume::service_id.eq(&service.id))
            .count()
            .await?,
        1
    );

    Ok(())
}

#[laravel::test]
async fn deletes_the_volume_after_the_agent_removes_it(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let service = service(&app, &owner).await?;

    app.post(format!("/dashboard/services/{}/volume", service.id))
        .acting_as(&owner)
        .form([("mount_path", "/data")])
        .await
        .assert_status(302);

    let _http = agent();

    app.delete(format!("/dashboard/services/{}/volume", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    assert!(Volume::first_where(Volume::service_id.eq(&service.id)).await?.is_none());

    Ok(())
}

#[laravel::test]
async fn keeps_the_volume_when_the_agent_reports_it_in_use(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let service = service(&app, &owner).await?;

    app.post(format!("/dashboard/services/{}/volume", service.id))
        .acting_as(&owner)
        .form([("mount_path", "/data")])
        .await
        .assert_status(302);

    let _http = client::fake().with(
        "*",
        client::response().status(409).json(json!({ "error": "volume in use" })),
    );

    app.delete(format!("/dashboard/services/{}/volume", service.id))
        .acting_as(&owner)
        .await
        .assert_status(409);

    assert!(Volume::first_where(Volume::service_id.eq(&service.id)).await?.is_some());

    Ok(())
}
