use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Member, Project, Service, User};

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

async fn project(app: &Application, user: &User) -> laravel::Result<Project> {
    app.post("/dashboard/projects")
        .acting_as(user)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    let member = Member::first_where(Member::user_id.eq(&user.id))
        .await?
        .expect("the trigger creates a membership");

    Project::first_where(Project::organization_id.eq(&member.organization_id))
        .await?
        .ok_or_else(|| laravel::Error::msg("the Project exists"))
}

#[laravel::test]
async fn creates_a_service_with_a_platform_subdomain_and_toggles_auto_deploy(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([
            ("name", "Main API"),
            ("repo_url", "https://github.com/acme/api"),
            ("branch", "release"),
            ("container_port", "8080"),
            ("health_path", "/healthz"),
        ])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");

    assert_eq!(service.name, "Main API");
    assert_eq!(service.slug, "api-utama");
    assert_eq!(service.branch, "release");
    assert_eq!(service.container_port, 8080);
    assert_eq!(service.health_path.as_deref(), Some("/healthz"));
    assert!(service.platform_hostname.starts_with("api-utama-"));
    assert!(service.auto_deploy);
    assert_eq!(service.cpu_limit.to_string(), "0.50");
    assert_eq!(service.memory_limit_mb, 512);

    app.patch(format!("/dashboard/services/{}", service.id))
        .acting_as(&owner)
        .form([("auto_deploy", "off")])
        .await
        .assert_redirect_to(format!("/dashboard/services/{}", service.id));

    let service = Service::find(service.id).await?.expect("the Service still exists");
    assert!(!service.auto_deploy);

    app.delete(format!("/dashboard/services/{}", service.id))
        .acting_as(&owner)
        .form([("confirmation", "salah")])
        .await
        .assert_status(422);

    app.delete(format!("/dashboard/services/{}", service.id))
        .acting_as(&owner)
        .form([("confirmation", "Main API")])
        .await
        .assert_redirect_to(format!("/dashboard/projects/{}", project.id));

    assert!(Service::find(service.id).await?.is_none());

    Ok(())
}

#[laravel::test]
async fn rejects_a_third_service_in_a_project(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;
    let path = format!("/dashboard/projects/{}/services", project.id);

    for name in ["first", "second"] {
        app.post(path.clone())
            .acting_as(&owner)
            .form([("name", name), ("repo_url", "https://github.com/acme/app")])
            .await
            .assert_status(302);
    }

    app.post(path)
        .acting_as(&owner)
        .form([("name", "third"), ("repo_url", "https://github.com/acme/app")])
        .await
        .assert_status(409);

    assert_eq!(Service::query().count().await?, 2);

    Ok(())
}

#[laravel::test]
async fn rejects_repository_urls_that_are_not_public_https(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;
    let path = format!("/dashboard/projects/{}/services", project.id);

    for bad_url in [
        "http://github.com/acme/app",
        "https://localhost/app",
        "https://[::1]/app",
        "https://169.254.169.254/latest",
        "https://10.0.0.1/acme/app",
        "https://agent:8081/acme/app",
        "https://127.0.0.1.nip.io/acme/app",
        "https://169.254.169.254.sslip.io/acme/app",
    ] {
        app.post(path.clone())
            .acting_as(&owner)
            .form([("name", "first"), ("repo_url", bad_url)])
            .await
            .assert_status(422);
    }

    app.post(path)
        .acting_as(&owner)
        .form([
            ("name", "first"),
            ("repo_url", "https://github.com/acme/app"),
            ("branch", "--upload-pack=sh"),
        ])
        .await
        .assert_status(422);

    assert_eq!(Service::query().count().await?, 0);

    Ok(())
}

#[laravel::test]
async fn lists_deployments_on_the_service_and_shows_their_detail(app: Application) -> laravel::Result<()> {
    use laravel::time::Timestamp;

    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");

    let deployment = create!(app::models::Deployment {
        id: laravel::str::uuid().to_string(),
        service_id: service.id.clone(),
        status: "running".to_owned(),
        commit_sha: Some("0123456789abcdef".to_owned()),
        image_ref: Some("stealth/service:1".to_owned()),
        build_log_key: None,
        runtime_log_key: None,
        error_message: None,
        created_by: Some(owner.id.clone()),
        started_at: Some(Timestamp::now()),
        finished_at: Some(Timestamp::now()),
    })
    .await?;

    app.get(format!("/dashboard/services/{}", service.id))
        .acting_as(&owner)
        .await
        .assert_inertia()
        .component("Services/Show")
        .has_count("deployments", 1);

    app.get(format!(
        "/dashboard/services/{}/deployments/{}",
        service.id, deployment.id
    ))
    .acting_as(&owner)
    .await
    .assert_inertia()
    .component("Deployments/Show")
    .equals("deployment.status", "running");

    Ok(())
}

#[laravel::test]
async fn lists_every_service_in_the_organization(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    app.get("/dashboard/services")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Services/Index")
        .has_count("services", 1);

    Ok(())
}

#[laravel::test]
async fn starts_stops_and_restarts_a_service_through_the_agent(app: Application) -> laravel::Result<()> {
    use app::models::Node;
    use laravel::http::client;
    use serde_json::json;

    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;

    laravel::model::create!(Node {
        id: laravel::str::uuid().to_string(),
        name: "node-1",
        base_url: "http://agent:8081".to_owned(),
        token_hash: "hash".to_owned(),
        status: "healthy".to_owned(),
        last_seen_at: Some(laravel::time::Timestamp::now()),
        capacity: json!({}),
    })
    .await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");
    let id = service.id.clone();
    laravel::db::query!(r#"UPDATE "service" SET "status" = 'running' WHERE "id" = {id}"#)
        .update()
        .await?;

    let http = client::fake().with("*", |_: &client::Request| json!({ "serviceId": "ignored" }));

    app.post(format!("/dashboard/services/{}/stop", service.id))
        .acting_as(&owner)
        .await
        .assert_redirect_to(format!("/dashboard/services/{}", service.id));
    assert_eq!(
        Service::find(service.id.clone())
            .await?
            .expect("the Service exists")
            .status,
        "stopped"
    );

    app.post(format!("/dashboard/services/{}/start", service.id))
        .acting_as(&owner)
        .await
        .assert_redirect_to(format!("/dashboard/services/{}", service.id));
    assert_eq!(
        Service::find(service.id.clone())
            .await?
            .expect("the Service exists")
            .status,
        "running"
    );

    app.post(format!("/dashboard/services/{}/restart", service.id))
        .acting_as(&owner)
        .await
        .assert_redirect_to(format!("/dashboard/services/{}", service.id));
    assert_eq!(
        Service::find(service.id).await?.expect("the Service exists").status,
        "running"
    );

    http.assert_sent_count(3);

    Ok(())
}

#[laravel::test]
async fn updates_service_configuration_and_rejects_invalid_values(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");

    app.patch(format!("/dashboard/services/{}/config", service.id))
        .acting_as(&owner)
        .form([
            ("repo_url", "http://127.0.0.1/evil"),
            ("branch", "main"),
            ("dockerfile_path", "Dockerfile"),
            ("container_port", "8080"),
        ])
        .await
        .assert_status(422);

    app.patch(format!("/dashboard/services/{}/config", service.id))
        .acting_as(&owner)
        .form([
            ("repo_url", "https://github.com/acme/api-v2"),
            ("branch", "production"),
            ("dockerfile_path", "docker/Dockerfile.prod"),
            ("container_port", "9000"),
            ("health_path", "/readyz"),
        ])
        .await
        .assert_redirect_to(format!("/dashboard/services/{}", service.id));

    let updated = Service::find(service.id).await?.expect("the Service still exists");
    assert_eq!(updated.repo_url, "https://github.com/acme/api-v2");
    assert_eq!(updated.branch, "production");
    assert_eq!(updated.dockerfile_path, "docker/Dockerfile.prod");
    assert_eq!(updated.container_port, 9000);
    assert_eq!(updated.health_path.as_deref(), Some("/readyz"));

    Ok(())
}
