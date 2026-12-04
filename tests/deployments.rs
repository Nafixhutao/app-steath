use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::{Node, Project, Service, User};
use app::platform::{deployments, jobs};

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
async fn triggers_a_deployment_and_blocks_a_second_one(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let (service, _) = service(&app, &owner).await?;

    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    let deployment = app::models::Deployment::first_where(app::models::Deployment::service_id.eq(&service.id))
        .await?
        .expect("the Deployment exists");
    assert_eq!(deployment.status, "queued");
    assert_eq!(
        Service::find(service.id.clone())
            .await?
            .expect("the Service exists")
            .status,
        "deploying"
    );

    let job = jobs::claim().await?.expect("the Build Job is claimable");
    assert_eq!(job.kind, "deployment.build");
    assert_eq!(job.payload["deploymentId"].as_str(), Some(deployment.id.as_str()));

    // A second trigger while the first is queued is a conflict.
    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(409);

    Ok(())
}

#[laravel::test]
async fn blocks_a_deployment_when_no_node_is_healthy(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let (service, _) = service(&app, &owner).await?;

    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(409);

    assert!(
        app::models::Deployment::first_where(app::models::Deployment::service_id.eq(&service.id))
            .await?
            .is_none()
    );

    Ok(())
}

#[laravel::test]
async fn cancels_a_queued_deployment_and_its_job(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let (service, _) = service(&app, &owner).await?;

    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    let deployment = app::models::Deployment::first_where(app::models::Deployment::service_id.eq(&service.id))
        .await?
        .expect("the Deployment exists");

    app.post(format!(
        "/dashboard/services/{}/deployments/{}/cancel",
        service.id, deployment.id
    ))
    .acting_as(&owner)
    .await
    .assert_status(302);

    let deployment = app::models::Deployment::find(deployment.id)
        .await?
        .expect("the Deployment still exists");
    assert_eq!(deployment.status, "cancelled");
    assert_eq!(
        Service::find(service.id).await?.expect("the Service exists").status,
        "not_deployed"
    );
    assert!(jobs::claim().await?.is_none());

    Ok(())
}

#[laravel::test]
async fn the_worker_builds_and_starts_the_image(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let (service, _) = service(&app, &owner).await?;

    let http = client::fake().with("*", |request: &client::Request| {
        let url = request.url();

        if url.ends_with("/v1/deployments") {
            json!({ "deploymentId": "ignored", "status": "running" })
        } else if url.contains("/v1/builds/") {
            json!({
                "buildId": "ignored",
                "status": "succeeded",
                "imageRef": "stealth/service:1",
                "commitSha": "0123456789abcdef"
            })
        } else if url.ends_with("/v1/builds") {
            json!({ "buildId": "ignored", "status": "running" })
        } else {
            json!({})
        }
    });

    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    let job = jobs::claim().await?.expect("the Build Job is claimable");
    let (status, _) = deployments::run_build_job(&job).await?;
    assert_eq!(status, "running");

    let deployment = app::models::Deployment::first_where(app::models::Deployment::service_id.eq(&service.id))
        .await?
        .expect("the Deployment exists");
    assert_eq!(deployment.status, "running");
    assert_eq!(deployment.image_ref.as_deref(), Some("stealth/service:1"));
    assert_eq!(
        Service::find(service.id).await?.expect("the Service exists").status,
        "running"
    );

    http.assert_sent_count(3);

    Ok(())
}

#[laravel::test]
async fn a_failed_build_leaves_the_service_undeployed(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let (service, _) = service(&app, &owner).await?;

    let _http = client::fake().with("*", |request: &client::Request| {
        if request.url().contains("/v1/builds/") {
            json!({
                "buildId": "ignored",
                "status": "failed",
                "error": "Dockerfile tidak ditemukan."
            })
        } else {
            json!({ "buildId": "ignored", "status": "running" })
        }
    });

    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    let job = jobs::claim().await?.expect("the Build Job is claimable");
    let (status, message) = deployments::run_build_job(&job).await?;
    assert_eq!(status, "failed");
    assert_eq!(message, "Dockerfile tidak ditemukan.");

    let deployment = app::models::Deployment::first_where(app::models::Deployment::service_id.eq(&service.id))
        .await?
        .expect("the Deployment exists");
    assert_eq!(deployment.status, "failed");
    assert_eq!(deployment.error_message.as_deref(), Some("Dockerfile tidak ditemukan."));
    assert_eq!(
        Service::find(service.id).await?.expect("the Service exists").status,
        "not_deployed"
    );

    Ok(())
}

/// Puts an earlier Deployment in the state a healthy Deploy leaves behind.
async fn mark_running(deployment_id: &str, service_id: &str) -> laravel::Result<()> {
    laravel::db::query!(
        r#"UPDATE "deployment"
           SET "status" = 'running', "imageRef" = 'stealth/service:1',
               "commitSha" = '0123456789abcdef', "finishedAt" = now()
           WHERE "id" = {deployment_id}"#
    )
    .update()
    .await?;
    laravel::db::query!(r#"UPDATE "service" SET "status" = 'running' WHERE "id" = {service_id}"#)
        .update()
        .await?;

    Ok(())
}

#[laravel::test]
async fn rolls_back_to_the_image_an_earlier_deployment_built(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let (service, _) = service(&app, &owner).await?;

    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    let source = app::models::Deployment::first_where(app::models::Deployment::service_id.eq(&service.id))
        .await?
        .expect("the first Deployment exists");

    // The first trigger left a Build Job queued; close it so the next claim is
    // the rollback or redeploy this test is about.
    let first_job = jobs::claim().await?.expect("the first Build Job is claimable");
    jobs::complete(&first_job.id, "succeeded").await?;
    mark_running(&source.id, &service.id).await?;

    app.post(format!(
        "/dashboard/services/{}/deployments/{}/rollback",
        service.id, source.id
    ))
    .acting_as(&owner)
    .await
    .assert_status(302);

    let rollback = app::models::Deployment::query()
        .filter(laravel::db::col("id").ne(&source.id))
        .first()
        .await?
        .expect("the rollback Deployment exists");
    assert_eq!(rollback.status, "deploying");
    assert_eq!(rollback.image_ref.as_deref(), Some("stealth/service:1"));
    assert_eq!(rollback.commit_sha.as_deref(), Some("0123456789abcdef"));

    let job = jobs::claim().await?.expect("the rollback Job is claimable");
    assert_eq!(job.kind, "deployment.rollback");

    let _http = client::fake().with("*", |request: &client::Request| {
        if request.url().ends_with("/v1/deployments") {
            json!({ "deploymentId": "ignored", "status": "running" })
        } else {
            json!({})
        }
    });

    let (status, _) = deployments::run_rollback_job(&job).await?;
    assert_eq!(status, "running");

    let rollback = app::models::Deployment::find(rollback.id)
        .await?
        .expect("the rollback Deployment exists");
    assert_eq!(rollback.status, "running");
    assert_eq!(
        Service::find(service.id).await?.expect("the Service exists").status,
        "running"
    );

    Ok(())
}

#[laravel::test]
async fn redeploys_the_same_commit_as_the_previous_deployment(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let (service, _) = service(&app, &owner).await?;

    app.post(format!("/dashboard/services/{}/deployments", service.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    let source = app::models::Deployment::first_where(app::models::Deployment::service_id.eq(&service.id))
        .await?
        .expect("the first Deployment exists");

    // The first trigger left a Build Job queued; close it so the next claim is
    // the rollback or redeploy this test is about.
    let first_job = jobs::claim().await?.expect("the first Build Job is claimable");
    jobs::complete(&first_job.id, "succeeded").await?;
    mark_running(&source.id, &service.id).await?;

    app.post(format!(
        "/dashboard/services/{}/deployments/{}/redeploy",
        service.id, source.id
    ))
    .acting_as(&owner)
    .await
    .assert_status(302);

    let redeploy = app::models::Deployment::query()
        .filter(laravel::db::col("id").ne(&source.id))
        .first()
        .await?
        .expect("the redeploy Deployment exists");
    assert_eq!(redeploy.status, "queued");
    assert_eq!(redeploy.commit_sha.as_deref(), Some("0123456789abcdef"));

    let job = jobs::claim().await?.expect("the Build Job is claimable");
    assert_eq!(job.kind, "deployment.build");
    assert_eq!(job.payload["deploymentId"].as_str(), Some(redeploy.id.as_str()));

    Ok(())
}
