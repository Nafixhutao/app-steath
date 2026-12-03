use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::{CustomDomain, Node, Project, Service, User};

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

async fn service(app: &Application, user: &User) -> laravel::Result<(Service, Project)> {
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

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");

    Ok((service, project))
}

#[laravel::test]
async fn adds_a_pending_custom_domain_with_instructions(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let (service, _) = service(&app, &owner).await?;

    app.post("/dashboard/domains")
        .acting_as(&owner)
        .form([("service_id", service.id.as_str()), ("hostname", "App.Example.com.")])
        .await
        .assert_status(302);

    let domain = CustomDomain::first_where(CustomDomain::service_id.eq(&service.id))
        .await?
        .expect("the Custom Domain exists");
    assert_eq!(domain.hostname, "app.example.com");
    assert_eq!(domain.status, "pending");
    assert_eq!(domain.verification_token.len(), 32);

    app.get("/dashboard/domains")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Domains/Index")
        .has_count("domains", 1);

    Ok(())
}

#[laravel::test]
async fn rejects_a_hostname_a_platform_subdomain_already_uses(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let (service, _) = service(&app, &owner).await?;

    // The Service's own platform hostname is not available as a Custom Domain.
    let taken = service.platform_hostname.clone();
    app.post("/dashboard/domains")
        .acting_as(&owner)
        .form([("service_id", service.id.as_str()), ("hostname", taken.as_str())])
        .await
        .assert_status(409);

    assert!(
        CustomDomain::first_where(CustomDomain::service_id.eq(&service.id))
            .await?
            .is_none()
    );

    Ok(())
}

#[laravel::test]
async fn deletes_a_domain_after_removing_its_route(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let (service, _) = service(&app, &owner).await?;

    app.post("/dashboard/domains")
        .acting_as(&owner)
        .form([("service_id", service.id.as_str()), ("hostname", "app.example.com")])
        .await
        .assert_status(302);

    let _http = client::fake().with(
        "*",
        |_request: &client::Request| json!({ "serviceId": "ignored", "hostname": "app.example.com", "routed": false }),
    );

    app.delete(format!("/dashboard/services/{}/domain", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    assert!(
        CustomDomain::first_where(CustomDomain::service_id.eq(&service.id))
            .await?
            .is_none()
    );

    Ok(())
}
