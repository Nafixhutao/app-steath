use laravel::prelude::*;
use serde_json::{Value, json};

use crate::platform::custom_domains;

#[laravel::query]
pub struct AskQuery {
    #[default]
    pub token: String,
    #[default]
    pub domain: String,
    #[default]
    pub hostname: String,
}

/// Caddy's on-demand TLS permission endpoint. Caddy calls it before issuing a
/// certificate, so the platform answers 200 only for a Platform Subdomain, the
/// shared S3 endpoint, or an active Custom Domain. Caddy sends no custom
/// headers, so the Agent token travels in the query string; it is
/// `AGENT_ASK_TOKEN`, which grants nothing else.
pub async fn ask(Query(query): Query<AskQuery>) -> laravel::Result<Json<Value>> {
    if !token_matches(&query.token) {
        return Err(laravel::abort_with(StatusCode::UNAUTHORIZED, "unauthorized"));
    }

    let hostname = if query.domain.trim().is_empty() {
        query.hostname
    } else {
        query.domain
    };
    let allowed = custom_domains::is_certificate_hostname_allowed(&hostname).await?;
    if !allowed {
        return Err(laravel::abort_with(StatusCode::FORBIDDEN, "forbidden"));
    }

    Ok(Json(json!({ "allowed": true })))
}

fn token_matches(candidate: &str) -> bool {
    let expected = std::env::var("AGENT_ASK_TOKEN")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| {
            std::env::var("AGENT_TOKEN")
                .ok()
                .filter(|value| !value.trim().is_empty())
        })
        .unwrap_or_default();
    if expected.is_empty() {
        return false;
    }

    constant_time_eq(candidate.as_bytes(), expected.as_bytes())
}

/// No `subtle` dependency is needed for one comparison: the loop always walks
/// the same number of bytes and folds every difference into one accumulator.
fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }

    left.iter()
        .zip(right)
        .fold(0u8, |difference, (left, right)| difference | (left ^ right))
        == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_tokens_without_leaking_length() {
        assert!(constant_time_eq(b"secret", b"secret"));
        assert!(!constant_time_eq(b"secret", b"secrez"));
        assert!(!constant_time_eq(b"secret", b"secret-longer"));
        assert!(!constant_time_eq(b"", b"a"));
    }
}
