use laravel::db;
use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::User;
use app::platform::{mailer, secrets};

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

async fn provider(
    name: &str,
    enabled: bool,
    priority: i32,
    api_key: Option<&str>,
    api_secret: Option<&str>,
) -> laravel::Result<()> {
    let key = match api_key {
        Some(value) => Some(secrets::encrypt(value)?),
        None => None,
    };
    let secret = match api_secret {
        Some(value) => Some(secrets::encrypt(value)?),
        None => None,
    };

    db::query!(
        r#"UPDATE "email_provider"
           SET "enabled" = {enabled}, "priority" = {priority},
               "apiKeyEncrypted" = {key}, "apiSecretEncrypted" = {secret},
               "fromEmail" = 'hello@stealth.test', "fromName" = 'Stealth',
               "usedMonth" = 0, "usedDay" = 0, "quotaMonth" = '', "quotaDay" = ''
           WHERE "provider" = {name}"#
    )
    .update()
    .await?;

    Ok(())
}

fn mail(to: &str) -> mailer::MailInput {
    mailer::MailInput {
        to: to.to_owned(),
        subject: "Halo".to_owned(),
        html: "<p>Halo</p>".to_owned(),
        text: "Halo".to_owned(),
    }
}

#[laravel::test]
async fn delivers_queued_mail_through_resend(_app: Application) -> laravel::Result<()> {
    provider("resend", true, 1, Some("re_test"), None).await?;

    let _http = client::fake().with("https://api.resend.com/emails", |_request: &client::Request| {
        client::response().json(json!({ "id": "msg_1" }))
    });

    let id = mailer::enqueue(&mail("teammate@example.com")).await?;
    assert_eq!(mailer::process_batch().await?, (1, 0, 0));

    #[derive(laravel::db::FromRow)]
    struct Sent {
        status: String,
        provider: Option<String>,
        #[db(rename = "providerMessageId")]
        provider_message_id: Option<String>,
    }

    let sent = db::query!(r#"SELECT "status", "provider", "providerMessageId" FROM "email_outbox" WHERE "id" = {id}"#)
        .select_one_as::<Sent>()
        .await?
        .expect("the message exists");
    assert_eq!(sent.status, "sent");
    assert_eq!(sent.provider.as_deref(), Some("resend"));
    assert_eq!(sent.provider_message_id.as_deref(), Some("msg_1"));

    let used_day = db::query!(r#"SELECT "usedDay" FROM "email_provider" WHERE "provider" = 'resend'"#)
        .scalar::<i32>()
        .await?
        .unwrap_or(0);
    assert_eq!(used_day, 1);

    Ok(())
}

#[laravel::test]
async fn falls_back_to_the_next_provider_after_a_quota_response(_app: Application) -> laravel::Result<()> {
    provider("resend", true, 1, Some("re_test"), None).await?;
    provider("mailjet", true, 2, Some("mj_key"), Some("mj_secret")).await?;

    let _http = client::fake().with("*", |request: &client::Request| {
        if request.url().contains("resend") {
            client::response().status(429).json(json!({ "message": "quota" }))
        } else {
            client::response().json(json!({
                "Messages": [{ "Status": "success", "To": [{ "MessageUUID": "mj_1" }] }]
            }))
        }
    });

    #[derive(Debug, laravel::db::FromRow)]
    struct Prov {
        enabled: bool,
        priority: i32,
        #[db(rename = "usedMonth")]
        used_month: i32,
        #[db(rename = "monthlyLimit")]
        monthly_limit: i32,
        #[db(rename = "usedDay")]
        used_day: i32,
        #[db(rename = "dailyLimit")]
        daily_limit: i32,
    }
    let provs = db::query!(r#"SELECT "enabled", "priority", "usedMonth", "monthlyLimit", "usedDay", "dailyLimit" FROM "email_provider" ORDER BY "provider""#)
        .select_as::<Prov>()
        .await?;
    for (i, p) in provs.iter().enumerate() {
        eprintln!(
            "provider {i}: enabled={} priority={} month={}/{} day={}/{}",
            p.enabled, p.priority, p.used_month, p.monthly_limit, p.used_day, p.daily_limit
        );
    }

    let id = mailer::enqueue(&mail("teammate@example.com")).await?;
    assert_eq!(mailer::process_batch().await?, (1, 0, 0));

    #[derive(laravel::db::FromRow)]
    struct Sent {
        status: String,
        provider: Option<String>,
        #[db(rename = "providerMessageId")]
        provider_message_id: Option<String>,
    }

    let sent = db::query!(r#"SELECT "status", "provider", "providerMessageId" FROM "email_outbox" WHERE "id" = {id}"#)
        .select_one_as::<Sent>()
        .await?
        .expect("the message exists");
    assert_eq!(sent.status, "sent");
    assert_eq!(sent.provider.as_deref(), Some("mailjet"));
    assert_eq!(sent.provider_message_id.as_deref(), Some("mj_1"));

    let resend_quota = db::query!(r#"SELECT "usedMonth" FROM "email_provider" WHERE "provider" = 'resend'"#)
        .scalar::<i32>()
        .await?
        .unwrap_or(0);
    assert_eq!(resend_quota, 3000);

    Ok(())
}

#[laravel::test]
async fn retry_requeues_a_failed_delivery(_app: Application) -> laravel::Result<()> {
    let id = mailer::enqueue(&mail("retry@example.com")).await?;
    let id_ref = &id;
    db::query!(
        r#"UPDATE "email_outbox"
           SET "status" = 'failed', "attempts" = 4, "lastError" = 'provider down'
           WHERE "id" = {id_ref}"#
    )
    .update()
    .await?;

    let rows = mailer::list_outbox(10).await?;
    let listed = rows
        .iter()
        .find(|row| &row.id == id_ref)
        .expect("the delivery is listed");
    assert_eq!(listed.status, "failed");
    assert_eq!(listed.attempts, 4);
    assert_eq!(listed.last_error.as_deref(), Some("provider down"));

    mailer::retry(&id).await?;

    #[derive(laravel::db::FromRow)]
    struct Requeued {
        status: String,
        attempts: i32,
        #[db(rename = "lastError")]
        last_error: Option<String>,
    }
    let row = db::query!(r#"SELECT "status", "attempts", "lastError" FROM "email_outbox" WHERE "id" = {id_ref}"#)
        .select_one_as::<Requeued>()
        .await?
        .expect("the delivery exists");
    assert_eq!(row.status, "queued");
    assert_eq!(row.attempts, 0);
    assert!(row.last_error.is_none());

    Ok(())
}

#[laravel::test]
async fn an_invitation_queues_its_email(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;

    app.post("/dashboard/members/invite")
        .acting_as(&owner)
        .form([("email", "teammate@example.com"), ("role", "member")])
        .await
        .assert_status(302);

    let to = "teammate@example.com";
    let queued =
        db::query!(r#"SELECT "subject" FROM "email_outbox" WHERE "toEmail" = {to} ORDER BY "createdAt" DESC LIMIT 1"#)
            .scalar::<String>()
            .await?;
    assert!(queued.is_some());

    Ok(())
}

#[laravel::test]
async fn password_reset_enqueues_to_outbox_when_provider_is_enabled(app: Application) -> laravel::Result<()> {
    let user = owner("reset@example.com").await?;
    provider("resend", true, 1, Some("re_test"), None).await?;

    app.post("/forgot-password")
        .from("/forgot-password")
        .form([("email", user.email.as_str())])
        .await
        .assert_redirect_back();

    let to = "reset@example.com";
    let queued =
        db::query!(r#"SELECT "subject" FROM "email_outbox" WHERE "toEmail" = {to} ORDER BY "createdAt" DESC LIMIT 1"#)
            .scalar::<String>()
            .await?;
    assert_eq!(queued.as_deref(), Some("Reset your Stealth account password"));

    Ok(())
}
