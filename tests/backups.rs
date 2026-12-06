use laravel::db;
use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::{Node, Project, Restore, Service, User};
use app::platform::{backup_storage, backups, jobs, restores};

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

async fn organization_id(user: &User) -> laravel::Result<String> {
    let user_id = user.id.clone();
    db::query!(r#"SELECT "organizationId" FROM "member" WHERE "userId" = {user_id}"#)
        .scalar::<String>()
        .await?
        .ok_or_else(|| laravel::Error::msg("the membership exists"))
}

async fn project(app: &Application, user: &User) -> laravel::Result<Project> {
    app.post("/dashboard/projects")
        .acting_as(user)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    let organization_id = organization_id(user).await?;
    Project::first_where(Project::organization_id.eq(&organization_id))
        .await?
        .ok_or_else(|| laravel::Error::msg("the Project exists"))
}

/// Inserts one Backup row directly so the Job can be tested without waiting for
/// the 02.00 scheduler.
async fn backup(
    user: &User,
    project: &Project,
    target_type: &str,
    status: &str,
    storage_key: Option<&str>,
    storage_provider: Option<&str>,
) -> laravel::Result<String> {
    let organization_id = organization_id(user).await?;
    let project_id = project.id.clone();
    let target_id = laravel::str::uuid().to_string();
    let expired = status == "expired";
    let status = if expired { "completed" } else { status };

    #[derive(laravel::db::FromRow)]
    struct Inserted {
        id: String,
    }

    let inserted = db::query!(
        r#"INSERT INTO "backup" ("id", "organizationId", "projectId", "targetType",
             "targetId", "status", "storageKey", "storageProvider", "expiresAt")
           VALUES (gen_random_uuid()::text, {organization_id}, {project_id}, {target_type},
             {target_id}, {status}, {storage_key}, {storage_provider},
             CASE WHEN {expired} THEN now() - interval '1 day' ELSE now() + interval '7 days' END)
           RETURNING "id""#
    )
    .insert_returning_as::<Inserted>()
    .await?
    .ok_or_else(|| laravel::Error::msg("the Backup exists"))?;

    Ok(inserted.id)
}

fn agent(bytes: Vec<u8>) -> client::HttpFake {
    client::fake().with("*", move |request: &client::Request| {
        let method = request.method().as_str();
        let url = request.url();

        if method == "GET" && url.contains("/content") {
            client::response().body(bytes.clone())
        } else if method == "DELETE" {
            client::response().json(json!({ "backupId": "ignored", "removed": true }))
        } else if method == "POST" && url.contains("/v1/restores/") {
            client::response().json(json!({ "restoreId": "ignored", "status": "completed" }))
        } else if method == "POST" && (url.contains("/stop") || url.contains("/start")) {
            client::response().json(json!({ "serviceId": "ignored", "status": "running" }))
        } else {
            client::response().json(json!({ "backupId": "ignored", "sizeBytes": 3 }))
        }
    })
}

#[laravel::test]
async fn schedules_once_per_utc_day_after_two(app: Application) -> laravel::Result<()> {
    // 01.00 UTC is before the fixed daily run.
    assert_eq!(backups::schedule_daily_backups_at(1_796_259_600).await?, 0);
    assert_eq!(
        db::query!(r#"SELECT count(*) AS "count" FROM "backup""#)
            .scalar::<i64>()
            .await?
            .unwrap_or(0),
        0
    );

    // 02.00 UTC schedules the platform copy and its Job.
    assert_eq!(backups::schedule_daily_backups_at(1_796_263_200).await?, 1);
    // Calling again the same day is a no-op, which makes a worker restart safe.
    assert_eq!(backups::schedule_daily_backups_at(1_796_265_000).await?, 0);

    let job = jobs::claim().await?.expect("the Backup Job is claimable");
    assert_eq!(job.kind, "backup");
    assert!(job.payload["backupId"].as_str().is_some());

    let _ = &app;
    Ok(())
}

#[laravel::test]
async fn runs_a_backup_job_and_stores_the_artifact(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let backup_id = backup(&owner, &project, "database", "pending", None, None).await?;

    let _http = agent(vec![1, 2, 3]);

    let job = jobs::Job {
        id: laravel::str::uuid().to_string(),
        kind: "backup".to_owned(),
        payload: json!({ "backupId": backup_id }),
        status: "running".to_owned(),
        attempts: 1,
    };

    let (status, _) = backups::run_backup_job(&job).await?;
    assert_eq!(status, "completed");

    #[derive(laravel::db::FromRow)]
    struct Stored {
        status: String,
        #[db(rename = "storageKey")]
        storage_key: Option<String>,
        #[db(rename = "storageProvider")]
        storage_provider: Option<String>,
        #[db(rename = "sizeBytes")]
        size_bytes: i64,
    }

    let id = backup_id.clone();
    let stored = db::query!(
        r#"SELECT "status", "storageKey", "storageProvider", "sizeBytes"
           FROM "backup" WHERE "id" = {id}"#
    )
    .select_one_as::<Stored>()
    .await?
    .expect("the Backup exists");

    assert_eq!(stored.status, "completed");
    assert_eq!(stored.size_bytes, 3);
    assert_eq!(stored.storage_provider.as_deref(), Some("local"));

    let key = stored.storage_key.expect("the local key exists");
    let bytes = backup_storage::get(&key, backup_storage::Provider::Local).await?;
    assert_eq!(bytes, vec![1, 2, 3]);

    // Clean up the artifact this test wrote into the local store.
    backup_storage::remove(&key, backup_storage::Provider::Local).await?;

    Ok(())
}

#[laravel::test]
async fn prunes_expired_backups_and_their_objects(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let project = project(&app, &owner).await?;
    let id = backup(&owner, &project, "database", "expired", None, None).await?;

    let key = format!("backups/{}/{id}.backup", organization_id(&owner).await?);
    backup_storage::put(&key, &[9, 9]).await?;

    let id_value = id.clone();
    db::query!(
        r#"UPDATE "backup" SET "storageKey" = {key}, "storageProvider" = 'local'
           WHERE "id" = {id_value}"#
    )
    .update()
    .await?;

    assert_eq!(backups::prune_backups().await?, 1);
    assert!(
        db::query!(r#"SELECT 1 FROM "backup" WHERE "id" = {id}"#)
            .scalar::<i32>()
            .await?
            .is_none()
    );
    assert!(
        backup_storage::get(&key, backup_storage::Provider::Local)
            .await
            .is_err()
    );

    Ok(())
}

#[laravel::test]
async fn restores_only_after_the_typed_confirmation(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);

    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");
    let service_id = service.id.clone();
    db::query!(r#"UPDATE "service" SET "status" = 'running' WHERE "id" = {service_id}"#)
        .update()
        .await?;

    let backup_id = backup(&owner, &project, "database", "completed", None, None).await?;
    let key = format!("backups/{}/{backup_id}.backup", organization_id(&owner).await?);
    backup_storage::put(&key, &[4, 5, 6]).await?;
    let id = backup_id.clone();
    db::query!(
        r#"UPDATE "backup" SET "storageKey" = {key}, "storageProvider" = 'local'
           WHERE "id" = {id}"#
    )
    .update()
    .await?;

    // A click alone is not enough: the typed target name must match.
    app.post(format!("/dashboard/backups/{backup_id}/restore"))
        .acting_as(&owner)
        .form([("confirmation", "wrong")])
        .await
        .assert_status(422);

    let _http = agent(vec![4, 5, 6]);

    app.post(format!("/dashboard/backups/{backup_id}/restore"))
        .acting_as(&owner)
        .form([("confirmation", "PostgreSQL Database")])
        .await
        .assert_status(302);

    let restore = Restore::first_where(Restore::backup_id.eq(&backup_id))
        .await?
        .expect("the Restore exists");
    assert_eq!(restore.status, "pending");

    let job = jobs::claim().await?.expect("the Restore Job is claimable");
    assert_eq!(job.kind, "restore");

    let (restored, _) = restores::run_restore_job(&job).await?;
    assert_eq!(restored, "completed");

    let restore_id = restore.id.clone();
    assert_eq!(
        db::query!(r#"SELECT "status" FROM "restore" WHERE "id" = {restore_id}"#)
            .scalar::<String>()
            .await?
            .as_deref(),
        Some("completed")
    );
    let service_id = service.id.clone();
    assert_eq!(
        db::query!(r#"SELECT "status" FROM "service" WHERE "id" = {service_id}"#)
            .scalar::<String>()
            .await?
            .as_deref(),
        Some("running")
    );

    backup_storage::remove(&key, backup_storage::Provider::Local).await?;

    Ok(())
}

#[laravel::test]
async fn allows_downloading_a_completed_backup_and_blocks_regular_members(app: Application) -> laravel::Result<()> {
    let owner_user = owner("owner@example.com").await?;
    let member_user = owner("member@example.com").await?;
    let project = project(&app, &owner_user).await?;
    let org_id = organization_id(&owner_user).await?;
    let member_id = member_user.id.clone();
    db::query!(
        r#"INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt")
           VALUES (gen_random_uuid()::text, {org_id}, {member_id}, 'member', now())"#
    )
    .statement()
    .await?;

    let backup_id = backup(&owner_user, &project, "database", "completed", None, None).await?;
    let key = format!("backups/{org_id}/{backup_id}.backup");
    backup_storage::put(&key, b"pgdump-bytes").await?;
    let id = backup_id.clone();
    db::query!(
        r#"UPDATE "backup" SET "storageKey" = {key}, "storageProvider" = 'local'
           WHERE "id" = {id}"#
    )
    .update()
    .await?;

    app.get(format!("/dashboard/backups/{backup_id}/download"))
        .acting_as(&member_user)
        .await
        .assert_not_found();

    app.get(format!("/dashboard/backups/{backup_id}/download"))
        .acting_as(&member_user)
        .with_session(serde_json::json!({ "active_organization_id": org_id }))
        .await
        .assert_forbidden();

    let response = app
        .get(format!("/dashboard/backups/{backup_id}/download"))
        .acting_as(&owner_user)
        .await;
    response
        .assert_ok()
        .assert_download(&format!("stealth-backup-{backup_id}.sql.gz"));
    assert_eq!(response.text(), "pgdump-bytes");

    backup_storage::remove(&key, backup_storage::Provider::Local).await?;

    Ok(())
}
