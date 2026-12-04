use laravel::testing::prelude::*;

#[laravel::test]
async fn the_api_reports_laravels_version(app: Application) {
    app.get("/api/version")
        .await
        .assert_ok()
        .assert_json(json!({ "laravel": laravel::VERSION }));
}

#[laravel::test]
async fn the_phpmyadmin_bridge_rejects_a_bogus_token(app: Application) {
    let response = app.get("/api/phpmyadmin/sso?token=bogus").await;
    response
        .assert_status(401)
        .assert_header("cache-control", "no-store")
        .assert_see("Sign-in failed");
}

#[laravel::test]
async fn a_node_agent_heartbeat_creates_and_updates_its_node(app: Application) -> laravel::Result<()> {
    unsafe {
        std::env::set_var("AGENT_TOKEN", "heartbeat-secret");
        std::env::set_var("AGENT_BASE_URL", "http://agent:8081/");
        std::env::set_var("AGENT_NAME", "node-heartbeat");
    }

    app.post("/api/nodes/heartbeat")
        .header("Authorization", "Bearer wrong-secret")
        .json(json!({ "capacity": { "cpuCount": 2 } }))
        .await
        .assert_status(401);

    app.post("/api/nodes/heartbeat")
        .header("Authorization", "Bearer heartbeat-secret")
        .json(json!({ "capacity": { "cpuCount": 2, "memoryMb": 4096 } }))
        .await
        .assert_ok()
        .assert_json_path("data.name", json!("node-heartbeat"));

    let node = app::models::Node::query()
        .filter(app::models::Node::name.eq("node-heartbeat"))
        .first()
        .await?
        .expect("heartbeat creates the node");
    assert_eq!(node.base_url, "http://agent:8081");
    assert_eq!(node.capacity["memoryMb"], json!(4096));
    assert!(node.last_seen_at.is_some());

    unsafe {
        std::env::remove_var("AGENT_TOKEN");
        std::env::remove_var("AGENT_BASE_URL");
        std::env::remove_var("AGENT_NAME");
    }

    Ok(())
}
