use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::User;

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

fn unset_runtime() {
    unsafe {
        std::env::remove_var("AI_AGENT_RUNTIME_URL");
        std::env::remove_var("AI_AGENT_RUNTIME_SECRET");
    }
}

#[laravel::test]
async fn the_agent_page_renders_even_without_a_runtime(app: Application) -> laravel::Result<()> {
    let user = owner("agent@example.com").await?;

    app.get("/dashboard/ai-agent")
        .acting_as(&user)
        .await
        .assert_inertia()
        .component("AiAgent/Index");

    Ok(())
}

#[laravel::test]
async fn proxies_session_calls_to_the_signed_runtime(app: Application) -> laravel::Result<()> {
    unset_runtime();
    let user = owner("agent@example.com").await?;

    // Without a runtime, status says so and a session start is 503, not a 500.
    let offline = app.get("/dashboard/ai-agent/status").acting_as(&user).await;
    offline.assert_status(200);
    assert_eq!(offline.json()["enabled"], json!(false));
    assert_eq!(offline.json()["info"], json!(null));
    app.post("/dashboard/ai-agent/sessions")
        .acting_as(&user)
        .json(json!({ "repoUrl": "https://github.com/acme/api" }))
        .await
        .assert_status(503);

    unsafe {
        std::env::set_var("AI_AGENT_RUNTIME_URL", "https://runtime.test/");
        std::env::set_var("AI_AGENT_RUNTIME_SECRET", "shared-secret");
    }

    let http = client::fake().with("*", |request: &client::Request| {
        let url = request.url();
        if url.contains("/v1/info") {
            client::response().json(json!({
                "data": {
                    "service": "agent-runtime",
                    "codexVersion": "0.9.0",
                    "activeSessions": 1,
                    "maxSessions": 4
                }
            }))
        } else if url.contains("/events") {
            client::response().body(
                "{\"seq\":1,\"kind\":\"status\",\"data\":{\"status\":\"working\"},\"at\":1}\n\
                 {\"seq\":2,\"kind\":\"message\",\"data\":{\"text\":\"Halo\"},\"at\":2}\n",
            )
        } else if url.contains("/diff") {
            client::response().json(json!({
                "data": { "diff": {
                    "patch": "diff --git a/x b/x",
                    "files": ["x"],
                    "stat": "1 file changed",
                    "branch": "agent/session-1",
                    "baseSha": "abc",
                    "truncated": false
                } }
            }))
        } else if url.contains("/prompt") {
            client::response().json(json!({ "data": { "accepted": true } }))
        } else if url.contains("/interrupt") {
            client::response().json(json!({ "data": { "interrupted": true } }))
        } else if request.method().as_str() == "DELETE" {
            client::response().json(json!({ "data": { "deleted": true } }))
        } else if request.method().as_str() == "POST" {
            client::response().json(json!({
                "data": { "id": "s1", "title": "api", "repoUrl": "https://github.com/acme/api", "status": "provisioning" }
            }))
        } else if url.contains("/v1/sessions/s1") {
            client::response().json(json!({
                "data": { "session": { "id": "s1", "title": "api", "status": "idle" } }
            }))
        } else {
            client::response().json(json!({
                "data": { "sessions": [{ "id": "s1", "title": "api", "status": "idle" }] }
            }))
        }
    });

    let status = app.get("/dashboard/ai-agent/status").acting_as(&user).await;
    status.assert_status(200);
    assert_eq!(status.json()["enabled"], json!(true));
    assert_eq!(status.json()["info"]["codexVersion"], json!("0.9.0"));

    let list = app.get("/dashboard/ai-agent/sessions").acting_as(&user).await;
    list.assert_status(200);
    assert_eq!(list.json()[0]["id"], json!("s1"));

    let created = app
        .post("/dashboard/ai-agent/sessions")
        .acting_as(&user)
        .json(json!({ "repoUrl": "https://github.com/acme/api", "title": "api" }))
        .await;
    created.assert_status(200);
    assert_eq!(created.json()["id"], json!("s1"));
    http.assert_sent(|request| request.method().as_str() == "POST" && request.url().ends_with("/v1/sessions"));

    // The signature covers timestamp, method and path.
    http.assert_sent(|request| {
        request.url().contains("/v1/sessions")
            && request
                .header("x-agent-signature")
                .is_some_and(|value| !value.is_empty())
    });

    let shown = app.get("/dashboard/ai-agent/sessions/s1").acting_as(&user).await;
    shown.assert_status(200);
    assert_eq!(shown.json()["id"], json!("s1"));

    app.post("/dashboard/ai-agent/sessions/s1/prompt")
        .acting_as(&user)
        .json(json!({ "prompt": "Tolong perbaiki bug" }))
        .await
        .assert_status(200);

    app.post("/dashboard/ai-agent/sessions/s1/interrupt")
        .acting_as(&user)
        .await
        .assert_status(200);

    let diff = app.get("/dashboard/ai-agent/sessions/s1/diff").acting_as(&user).await;
    diff.assert_status(200);
    assert_eq!(diff.json()["patch"], json!("diff --git a/x b/x"));

    let events = app
        .get("/dashboard/ai-agent/sessions/s1/events?after=0")
        .acting_as(&user)
        .await;
    events.assert_status(200);
    let body = events.text();
    assert!(body.contains("event: agent"), "the relay names each frame: {body}");
    assert!(body.contains("\"seq\":1"), "the first frame is relayed: {body}");
    assert!(body.contains("\"text\":\"Halo\""), "the later frame is relayed: {body}");

    app.delete("/dashboard/ai-agent/sessions/s1")
        .acting_as(&user)
        .await
        .assert_status(200);

    // Repository URLs that are not public HTTPS clones are refused before any call.
    for bad_url in [
        "git@github.com:acme/api.git",
        "https://127.0.0.1/acme/api",
        "https://[::1]/acme/api",
        "https://169.254.169.254/acme/api",
        "https://user:pass@github.com/acme/api",
    ] {
        app.post("/dashboard/ai-agent/sessions")
            .acting_as(&user)
            .json(json!({ "repoUrl": bad_url }))
            .await
            .assert_status(422);
    }

    unsafe {
        std::env::remove_var("AI_AGENT_RUNTIME_URL");
        std::env::remove_var("AI_AGENT_RUNTIME_SECRET");
    }

    Ok(())
}
