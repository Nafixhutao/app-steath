use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;
use laravel::time::Timestamp;

use app::models::{Deployment, Member, Project, Service, User};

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

async fn project(app: &Application, user: &User, name: &str) -> laravel::Result<Project> {
    app.post("/dashboard/projects")
        .acting_as(user)
        .form([("name", name)])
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
async fn counts_only_the_active_organizations_resources(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    project(&app, &owner, "Alpha").await?;

    let other = user("other@example.com").await?;
    project(&app, &other, "Beta").await?;

    app.get("/dashboard")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Dashboard")
        .has_count("projects", 1)
        .has_count("recent_deployments", 0)
        .equals("projects.0.name", "Alpha")
        .equals("usage.counts.projects.used", 1);

    Ok(())
}

#[laravel::test]
async fn shows_the_latest_deployments_across_services(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let project = project(&app, &owner, "Alpha").await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");

    create!(Deployment {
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

    app.get("/dashboard")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .has_count("recent_deployments", 1)
        .equals("recent_deployments.0.serviceName", "api")
        .equals("recent_deployments.0.projectName", "Alpha")
        .equals("recent_deployments.0.status", "running");

    Ok(())
}
