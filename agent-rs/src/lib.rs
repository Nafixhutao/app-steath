//! Node Agent for Stealth Hosting.
//!
//! The agent is the only process on a node that talks to the Docker socket. It
//! Builds images, runs Service containers, programs Caddy, provisions shared
//! database tenants and MinIO buckets, and reports host usage to the Control
//! Plane through the HTTP contract in `contracts/agent.openapi.yaml`.

pub mod api;
pub mod build;
pub mod config;
pub mod exec;
pub mod heartbeat;
pub mod hostmetrics;
pub mod node;
pub mod runtime;
pub mod scanner;
pub mod util;
