use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{AuditEvent, Member, Organization, Project, User};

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

async fn personal_organization(user: &User) -> laravel::Result<Organization> {
    let member = Member::first_where(Member::user_id.eq(&user.id))
        .await?
        .expect("the trigger creates a membership");

    Organization::find(member.organization_id)
        .await?
        .ok_or_else(|| laravel::Error::msg("the personal Organization exists"))
}

async fn add_member(organization: &Organization, user: &User, role: &str) -> laravel::Result<Member> {
    create!(Member {
        id: laravel::str::uuid().to_string(),
        organization_id: organization.id.clone(),
        user_id: user.id.clone(),
        role: role.to_owned(),
    })
    .await
}

#[laravel::test]
async fn a_project_is_created_listed_renamed_and_deleted(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let organization = personal_organization(&owner).await?;

    app.post("/dashboard/projects")
        .acting_as(&owner)
        .form([("name", "Alpha"), ("slug", "alpha")])
        .await
        .assert_status(302);

    let project = Project::first_where(Project::name.eq("Alpha"))
        .await?
        .expect("the Project exists");
    assert_eq!(project.organization_id, organization.id);
    assert_eq!(project.slug, "alpha");

    app.get("/dashboard/projects")
        .acting_as(&owner)
        .await
        .assert_inertia()
        .component("Projects/Index")
        .has_count("projects", 1);

    app.patch(format!("/dashboard/projects/{}", project.id))
        .acting_as(&owner)
        .form([("name", "Alpha Two"), ("slug", "alpha-two")])
        .await
        .assert_redirect_to(format!("/dashboard/projects/{}", project.id));

    let project = Project::find(project.id).await?.expect("the Project still exists");
    assert_eq!(project.name, "Alpha Two");
    assert_eq!(project.slug, "alpha-two");

    app.delete(format!("/dashboard/projects/{}", project.id))
        .acting_as(&owner)
        .form([("confirmation", "salah")])
        .await
        .assert_status(422);

    assert!(Project::find(project.id.clone()).await?.is_some());

    app.delete(format!("/dashboard/projects/{}", project.id))
        .acting_as(&owner)
        .form([("confirmation", "Alpha Two")])
        .await
        .assert_redirect_to("/dashboard/projects");

    assert!(Project::find(project.id).await?.is_none());

    let actions = AuditEvent::query()
        .filter(AuditEvent::organization_id.eq(&organization.id))
        .get()
        .await?;
    let saw = |action: &str| actions.iter().any(|event| event.action == action);

    assert!(saw("project.created"));
    assert!(saw("project.updated"));
    assert!(saw("project.deleted"));

    Ok(())
}

#[laravel::test]
async fn a_fourth_project_is_rejected_by_the_organization_quota(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;

    for name in ["First", "Second", "Third"] {
        app.post("/dashboard/projects")
            .acting_as(&owner)
            .form([("name", name)])
            .await
            .assert_status(302);
    }

    app.post("/dashboard/projects")
        .acting_as(&owner)
        .form([("name", "Empat")])
        .await
        .assert_status(409);

    assert_eq!(Project::query().count().await?, 3);

    Ok(())
}

#[laravel::test]
async fn members_can_read_but_not_create_or_delete_projects(app: Application) -> laravel::Result<()> {
    let owner = user("owner@example.com").await?;
    let organization = personal_organization(&owner).await?;
    let member_user = user("member@example.com").await?;
    add_member(&organization, &member_user, "member").await?;

    app.post("/dashboard/projects")
        .acting_as(&owner)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    let session = serde_json::json!({ "active_organization_id": organization.id });

    app.get("/dashboard/projects")
        .acting_as(&member_user)
        .with_session(session.clone())
        .await
        .assert_inertia()
        .component("Projects/Index")
        .has_count("projects", 1);

    app.post("/dashboard/projects")
        .acting_as(&member_user)
        .with_session(session)
        .form([("name", "Beta")])
        .await
        .assert_status(403);

    Ok(())
}

#[laravel::test]
async fn projects_are_isolated_between_organizations(app: Application) -> laravel::Result<()> {
    let first = user("first@example.com").await?;
    let second = user("second@example.com").await?;

    app.post("/dashboard/projects")
        .acting_as(&first)
        .form([("name", "Private")])
        .await
        .assert_status(302);

    let project = Project::first_where(Project::name.eq("Private"))
        .await?
        .expect("the Project exists");

    app.get(format!("/dashboard/projects/{}", project.id))
        .acting_as(&second)
        .await
        .assert_status(404);

    Ok(())
}

#[laravel::test]
async fn deleting_a_project_cleans_up_resources_on_node_agent(app: Application) -> laravel::Result<()> {
    use app::models::{Node, Service};
    use laravel::http::client;
    use serde_json::json;

    let owner = user("owner@example.com").await?;
    create!(Node {
        id: laravel::str::uuid().to_string(),
        name: "node-1",
        base_url: "http://agent:8081".to_owned(),
        token_hash: "hash".to_owned(),
        status: "healthy".to_owned(),
        last_seen_at: Some(laravel::time::Timestamp::now()),
        capacity: json!({}),
    })
    .await?;

    app.post("/dashboard/projects")
        .acting_as(&owner)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);
    let project = Project::first_where(Project::name.eq("Alpha"))
        .await?
        .expect("the Project exists");

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);
    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");

    let _http = client::fake().with("*", |_: &client::Request| json!({ "removed": true }));

    app.delete(format!("/dashboard/projects/{}", project.id))
        .acting_as(&owner)
        .form([("confirmation", "Alpha")])
        .await
        .assert_redirect_to("/dashboard/projects");

    assert!(Project::find(project.id).await?.is_none());
    _http.assert_sent(|request: &client::Request| {
        request.method().as_str() == "DELETE" && request.url().ends_with(&format!("/v1/services/{}", service.id))
    });

    Ok(())
}
