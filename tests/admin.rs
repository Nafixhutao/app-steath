use laravel::hash;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::User;

async fn user(email: &str, platform_admin: bool) -> laravel::Result<User> {
    create!(User {
        id: laravel::str::uuid().to_string(),
        name: email.split('@').next().unwrap_or("User"),
        email: email.to_string(),
        username: Some(email.replace(['@', '.'], "-")),
        display_username: None,
        image: None,
        platform_admin,
        password: Some(hash::make("secret123").await?),
        remember_token: None,
    })
    .await
}

const ADMIN_PAGES: &[(&str, &str)] = &[
    ("/admin", "Admin/Dashboard"),
    ("/admin/ai-chat", "Admin/AiChat"),
    ("/admin/users", "Admin/Users"),
    ("/admin/providers", "Admin/Providers"),
    ("/admin/usage", "Admin/Usage"),
    ("/admin/infrastructure", "Admin/Infrastructure"),
    ("/admin/workers", "Admin/Workers"),
    ("/admin/runs", "Admin/Runs"),
    ("/admin/logs", "Admin/Logs"),
    ("/admin/errors", "Admin/Errors"),
    ("/admin/incidents", "Admin/Incidents"),
    ("/admin/findings", "Admin/Findings"),
    ("/admin/traces", "Admin/Traces"),
    ("/admin/abuse-reports", "Admin/AbuseReports"),
    ("/admin/status", "Admin/Status"),
    ("/admin/settings", "Admin/Settings"),
];

#[laravel::test]
async fn every_admin_page_renders_for_the_allowlisted_account(app: Application) -> laravel::Result<()> {
    let admin = user("admin@example.com", true).await?;

    for (path, component) in ADMIN_PAGES {
        app.get(path)
            .acting_as(&admin)
            .await
            .assert_inertia()
            .component(component);
    }

    Ok(())
}

#[laravel::test]
async fn a_tenant_cannot_open_the_admin_console(app: Application) -> laravel::Result<()> {
    let tenant = user("tenant@example.com", false).await?;

    for (path, _) in ADMIN_PAGES {
        app.get(path).acting_as(&tenant).await.assert_status(403);
    }

    Ok(())
}

#[laravel::test]
async fn triages_an_abuse_report(app: Application) -> laravel::Result<()> {
    let admin = user("admin@example.com", true).await?;

    #[derive(laravel::db::FromRow)]
    struct Inserted {
        id: String,
    }

    let report = laravel::db::query!(
        r#"INSERT INTO "abuse_report" ("id", "targetUrl", "category", "description")
           VALUES (gen_random_uuid()::text, 'https://evil.example.com', 'phishing', 'test')
           RETURNING "id""#
    )
    .insert_returning_as::<Inserted>()
    .await?
    .expect("the report is stored");

    app.patch(format!("/admin/abuse-reports/{}", report.id))
        .acting_as(&admin)
        .form([("status", "triaged")])
        .await
        .assert_redirect_to("/admin/abuse-reports");

    let id = report.id;
    assert_eq!(
        laravel::db::query!(r#"SELECT "status" FROM "abuse_report" WHERE "id" = {id}"#)
            .scalar::<String>()
            .await?
            .as_deref(),
        Some("triaged")
    );

    // An unknown status is a validation error, not a silent no-op.
    app.patch(format!("/admin/abuse-reports/{id}"))
        .acting_as(&admin)
        .form([("status", "nonsense")])
        .await
        .assert_status(422);

    Ok(())
}

#[laravel::test]
async fn creates_and_resolves_an_incident(app: Application) -> laravel::Result<()> {
    let admin = user("admin@example.com", true).await?;

    app.post("/admin/incidents")
        .acting_as(&admin)
        .form([
            ("title", "Database lambat"),
            ("severity", "warning"),
            ("services", "api, web"),
            ("message", "Initial investigation"),
        ])
        .await
        .assert_redirect_to("/admin/incidents");

    #[derive(laravel::db::FromRow)]
    struct Incident {
        id: String,
        status: String,
        services: serde_json::Value,
    }

    let incident = laravel::db::query!(
        r#"SELECT "id", "status", "services" FROM "admin_incident" ORDER BY "createdAt" DESC LIMIT 1"#
    )
    .select_one_as::<Incident>()
    .await?
    .expect("the incident is stored");

    assert_eq!(incident.status, "investigating");
    assert_eq!(incident.services, serde_json::json!(["api", "web"]));

    app.patch(format!("/admin/incidents/{}", incident.id))
        .acting_as(&admin)
        .form([("status", "resolved")])
        .await
        .assert_redirect_to("/admin/incidents");

    let id = incident.id;
    assert_eq!(
        laravel::db::query!(r#"SELECT "status" FROM "admin_incident" WHERE "id" = {id}"#)
            .scalar::<String>()
            .await?
            .as_deref(),
        Some("resolved")
    );

    let events = laravel::db::query!(
        r#"SELECT count(*)::bigint AS "count" FROM "admin_incident_event" WHERE "incidentId" = {id}"#
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    assert_eq!(events, 2);

    Ok(())
}

use app::models::{Member, Node, Project, Service};
use laravel::http::client;
use serde_json::json;

async fn healthy_node() -> laravel::Result<Node> {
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

/// A running Service in the caller's personal Organization.
async fn running_service(app: &Application, owner: &User) -> laravel::Result<(Service, Project)> {
    app.post("/dashboard/projects")
        .acting_as(owner)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    let member = Member::first_where(Member::user_id.eq(&owner.id))
        .await?
        .expect("the trigger creates a membership");
    let project = Project::first_where(Project::organization_id.eq(&member.organization_id))
        .await?
        .expect("the Project exists");

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");
    let id = &service.id;
    laravel::db::query!(r#"UPDATE "service" SET "status" = 'running' WHERE "id" = {id}"#)
        .update()
        .await?;

    Ok((Service::find(service.id).await?.expect("the Service exists"), project))
}

#[laravel::test]
async fn suspends_and_restores_one_service_through_the_agent(app: Application) -> laravel::Result<()> {
    let admin = user("admin@example.com", true).await?;
    let owner = user("owner@example.com", false).await?;
    healthy_node().await?;
    let (service, _) = running_service(&app, &owner).await?;

    let http = client::fake().with("*", |_: &client::Request| json!({ "serviceId": "ignored" }));

    app.post(format!("/admin/suspensions/services/{}", service.id))
        .acting_as(&admin)
        .form([("action", "suspend")])
        .await
        .assert_redirect_to("/admin/abuse-reports");

    let suspended = Service::find(service.id.clone()).await?.expect("the Service exists");
    assert_eq!(suspended.status, "suspended");
    assert_eq!(suspended.suspended_from_status.as_deref(), Some("running"));

    app.post(format!("/admin/suspensions/services/{}", service.id))
        .acting_as(&admin)
        .form([("action", "unsuspend")])
        .await
        .assert_redirect_to("/admin/abuse-reports");

    let restored = Service::find(service.id).await?.expect("the Service exists");
    assert_eq!(restored.status, "running");
    assert_eq!(restored.suspended_from_status, None);

    let audits = laravel::db::query!(
        r#"SELECT count(*)::bigint AS "count" FROM "audit_event"
           WHERE "action" IN ('platform.service.suspended', 'platform.service.unsuspended')"#
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    assert_eq!(audits, 2);
    http.assert_sent_count(2);

    Ok(())
}

#[laravel::test]
async fn suspends_every_service_when_the_organization_is_suspended(app: Application) -> laravel::Result<()> {
    let admin = user("admin@example.com", true).await?;
    let owner = user("owner@example.com", false).await?;
    healthy_node().await?;
    let (service, project) = running_service(&app, &owner).await?;

    let _http = client::fake().with("*", |_: &client::Request| json!({ "serviceId": "ignored" }));

    app.post(format!("/admin/suspensions/organizations/{}", project.organization_id))
        .acting_as(&admin)
        .form([("action", "suspend")])
        .await
        .assert_redirect_to("/admin/abuse-reports");

    let suspended = Service::find(service.id.clone()).await?.expect("the Service exists");
    assert_eq!(suspended.status, "suspended");
    assert!(suspended.organization_suspended);

    let id = &project.organization_id;
    let organization_suspended = laravel::db::query!(
        r#"SELECT ("suspendedAt" IS NOT NULL) AS "suspended"
           FROM "organization" WHERE "id" = {id}"#
    )
    .scalar::<bool>()
    .await?
    .unwrap_or(false);
    assert!(organization_suspended);

    app.post(format!("/admin/suspensions/organizations/{}", project.organization_id))
        .acting_as(&admin)
        .form([("action", "unsuspend")])
        .await
        .assert_redirect_to("/admin/abuse-reports");

    let restored = Service::find(service.id).await?.expect("the Service exists");
    assert_eq!(restored.status, "running");
    assert!(!restored.organization_suspended);

    Ok(())
}

#[laravel::test]
async fn unsuspend_resolves_stale_deploying_status_when_no_deployment_is_active(
    app: Application,
) -> laravel::Result<()> {
    let admin = user("admin@example.com", true).await?;
    let owner = user("owner@example.com", false).await?;
    healthy_node().await?;
    let (service, _) = running_service(&app, &owner).await?;

    let service_id = service.id.clone();
    laravel::db::query!(r#"UPDATE "service" SET "status" = 'deploying' WHERE "id" = {service_id}"#)
        .update()
        .await?;

    let _http = client::fake().with("*", |_: &client::Request| json!({ "serviceId": "ignored" }));

    app.post(format!("/admin/suspensions/services/{}", service.id))
        .acting_as(&admin)
        .form([("action", "suspend")])
        .await
        .assert_redirect_to("/admin/abuse-reports");

    app.post(format!("/admin/suspensions/services/{}", service.id))
        .acting_as(&admin)
        .form([("action", "unsuspend")])
        .await
        .assert_redirect_to("/admin/abuse-reports");

    let restored = Service::find(service.id).await?.expect("the Service exists");
    assert_eq!(restored.status, "not_deployed");
    assert_eq!(restored.suspended_from_status, None);

    Ok(())
}
