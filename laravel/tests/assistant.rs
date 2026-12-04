use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::User;

/// `configure` menulis variabel env global proses yang dibaca ulang setiap
/// request, jadi dua test tidak boleh saling menyela di antara `configure`
/// dan request-nya.
static CONFIG: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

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

fn configure(enabled: bool) {
    unsafe {
        std::env::set_var("ADMIN_ASSISTANT_ENABLED", if enabled { "true" } else { "false" });
        std::env::remove_var("ADMIN_ASSISTANT_PROVIDER_BASE_URL");
        std::env::remove_var("ADMIN_ASSISTANT_PROVIDER_API_KEY");
        std::env::remove_var("ADMIN_ASSISTANT_MODEL");
        std::env::set_var(
            "ENV_ENCRYPTION_KEY",
            "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
        );
    }
}

#[laravel::test]
async fn the_ai_chat_page_renders_for_the_allowlisted_account(app: Application) -> laravel::Result<()> {
    let _config = CONFIG.lock().await;
    let admin = user("admin@example.com", true).await?;

    app.get("/admin/ai-chat")
        .acting_as(&admin)
        .await
        .assert_inertia()
        .component("Admin/AiChat");

    Ok(())
}

#[laravel::test]
async fn a_tenant_cannot_open_the_ai_chat_console(app: Application) -> laravel::Result<()> {
    let _config = CONFIG.lock().await;
    let tenant = user("tenant@example.com", false).await?;

    app.get("/admin/ai-chat").acting_as(&tenant).await.assert_status(403);
    app.get("/admin/ai-chat/status")
        .acting_as(&tenant)
        .await
        .assert_status(403);

    Ok(())
}

#[laravel::test]
async fn status_reports_enabled_without_models_before_a_provider_exists(app: Application) -> laravel::Result<()> {
    let _config = CONFIG.lock().await;
    configure(true);
    let admin = user("admin@example.com", true).await?;

    let response = app.get("/admin/ai-chat/status").acting_as(&admin).await;
    response.assert_status(200);
    let body = response.json();
    assert_eq!(body["enabled"], json!(true));
    assert_eq!(body["models"], json!([]));
    assert_eq!(body["defaultModel"], json!(null));
    assert!(body["usage"].is_object());
    assert!(body["tools"].as_array().is_some_and(|tools| tools.len() >= 12));

    Ok(())
}

#[laravel::test]
async fn a_disabled_assistant_refuses_to_answer(app: Application) -> laravel::Result<()> {
    let _config = CONFIG.lock().await;
    configure(false);
    let admin = user("admin@example.com", true).await?;

    app.post("/admin/ai-chat/chat")
        .acting_as(&admin)
        .json(json!({
            "id": "conversation",
            "messages": [{ "id": "m1", "role": "user", "parts": [{ "type": "text", "text": "halo" }] }],
        }))
        .await
        .assert_status(503);

    Ok(())
}

#[laravel::test]
async fn stores_and_archives_a_conversation(app: Application) -> laravel::Result<()> {
    let _config = CONFIG.lock().await;
    configure(true);
    let admin = user("admin@example.com", true).await?;

    let created = app
        .post("/admin/ai-chat/conversations")
        .acting_as(&admin)
        .json(json!({ "model": "model-a" }))
        .await;
    created.assert_status(200);
    let conversation_id = created.json()["id"].as_str().unwrap_or_default().to_owned();

    let listed = app.get("/admin/ai-chat/conversations").acting_as(&admin).await;
    listed.assert_status(200);
    assert_eq!(listed.json()["conversations"][0]["id"], json!(conversation_id));
    assert_eq!(listed.json()["conversations"][0]["model"], json!("model-a"));

    let detail = app
        .get(format!("/admin/ai-chat/conversations/{conversation_id}"))
        .acting_as(&admin)
        .await;
    detail.assert_status(200);
    assert_eq!(detail.json()["id"], json!(conversation_id));
    assert_eq!(detail.json()["messages"], json!([]));

    app.delete(format!("/admin/ai-chat/conversations/{conversation_id}"))
        .acting_as(&admin)
        .await
        .assert_status(200);

    app.get(format!("/admin/ai-chat/conversations/{conversation_id}"))
        .acting_as(&admin)
        .await
        .assert_status(404);

    Ok(())
}

#[laravel::test]
async fn rejects_a_chat_turn_that_does_not_end_with_the_user(app: Application) -> laravel::Result<()> {
    let _config = CONFIG.lock().await;
    configure(true);
    let admin = user("admin@example.com", true).await?;

    let created = app
        .post("/admin/ai-chat/conversations")
        .acting_as(&admin)
        .json(json!({}))
        .await;
    let conversation_id = created.json()["id"].as_str().unwrap_or_default().to_owned();

    app.post("/admin/ai-chat/chat")
        .acting_as(&admin)
        .json(json!({
            "id": conversation_id,
            "messages": [{ "id": "m1", "role": "assistant", "parts": [{ "type": "text", "text": "halo" }] }],
        }))
        .await
        .assert_status(422);

    Ok(())
}

#[laravel::test]
async fn masks_tests_and_deletes_a_provider(app: Application) -> laravel::Result<()> {
    let _config = CONFIG.lock().await;
    configure(true);
    let admin = user("admin@example.com", true).await?;
    let http = client::fake().with(
        "*",
        |_request: &client::Request| json!({ "data": [{ "id": "model-a" }, { "id": "model-b" }] }),
    );

    let saved = app
        .post("/admin/ai-chat/providers")
        .acting_as(&admin)
        .json(json!({
            "label": "Gateway",
            "baseUrl": "https://api.example.com/v1",
            "apiKey": "sk-secret-value",
            "defaultModel": "model-a",
        }))
        .await;
    saved.assert_status(200);
    let provider_id = saved.json()["id"].as_str().unwrap_or_default().to_owned();
    assert_eq!(saved.json()["hasKey"], json!(true));
    assert_eq!(saved.json()["active"], json!(true));
    assert_eq!(saved.json()["keyPreview"], json!("********"));
    assert!(saved.json().get("apiKey").is_none());

    let tested = app
        .post("/admin/ai-chat/providers/test")
        .acting_as(&admin)
        .json(json!({ "id": provider_id }))
        .await;
    tested.assert_status(200);
    assert_eq!(tested.json()["ok"], json!(true));
    assert_eq!(tested.json()["models"], json!(2));

    let status = app.get("/admin/ai-chat/status").acting_as(&admin).await;
    status.assert_status(200);
    assert_eq!(status.json()["defaultModel"], json!("model-a"));
    assert!(
        status.json()["models"]
            .as_array()
            .is_some_and(|models| models.len() == 2)
    );

    app.delete(format!("/admin/ai-chat/providers/{provider_id}"))
        .acting_as(&admin)
        .await
        .assert_status(200);

    let listed = app.get("/admin/ai-chat/providers").acting_as(&admin).await;
    listed.assert_status(200);
    assert_eq!(listed.json()["providers"], json!([]));

    drop(http);
    Ok(())
}
