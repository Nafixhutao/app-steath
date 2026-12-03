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
            ("message", "Investigasi awal"),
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
