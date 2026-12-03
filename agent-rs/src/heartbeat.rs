//! Periodically tells the Control Plane that this node is alive and what it can
//! do. The Control Plane blocks new Deployments while no heartbeat has arrived
//! recently, so this loop is what keeps Deployments allowed.

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;

use crate::node::NodeInfo;

pub struct Sender {
    url: String,
    token: String,
    interval: Duration,
    info: Arc<NodeInfo>,
    client: reqwest::Client,
}

#[derive(Serialize)]
struct Payload<'a> {
    capacity: &'a crate::api::contract::NodeInfo,
}

impl Sender {
    pub fn new(
        control_plane_url: &str,
        token: impl Into<String>,
        interval: Duration,
        info: Arc<NodeInfo>,
    ) -> Self {
        let url = format!(
            "{}/api/nodes/heartbeat",
            control_plane_url.trim_end_matches('/')
        );
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            url,
            token: token.into(),
            interval,
            info,
            client,
        }
    }

    /// Sends one heartbeat immediately, then on every interval until the task is
    /// dropped. A failure is logged and retried on the next tick.
    pub async fn run(self) {
        let mut ticker = tokio::time::interval(self.interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

        loop {
            if let Err(error) = self.send().await {
                tracing::warn!("heartbeat failed: {error}");
            }
            ticker.tick().await;
        }
    }

    async fn send(&self) -> Result<(), String> {
        let capacity = self.info.info().await;
        let payload = Payload {
            capacity: &capacity,
        };
        let response = self
            .client
            .post(&self.url)
            .header("Authorization", format!("Bearer {}", self.token))
            .json(&payload)
            .send()
            .await
            .map_err(|error| format!("send heartbeat: {error}"))?;

        let status = response.status();
        if status != reqwest::StatusCode::OK {
            let body = response.text().await.unwrap_or_default();
            let body: String = body.chars().take(512).collect();
            return Err(format!("heartbeat rejected with {status}: {body}"));
        }

        Ok(())
    }
}
