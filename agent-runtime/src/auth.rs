use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    extract::{Request, State},
    http::StatusCode,
    middleware::Next,
    response::Response,
};
// hmac 0.13 moved `new_from_slice` onto `KeyInit`; the old re-export from `Mac`
// is gone, so the trait has to be named to keep the call site unchanged.
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

use crate::AppState;

const MAX_CLOCK_SKEW_SECS: u64 = 300;

/// Shared-secret authentication for every route except `/health`.
///
/// The Control Plane signs `timestamp.method.path` with the internal secret. The
/// runtime never accepts a browser session or a client-supplied organization id;
/// only the gateway can reach this port.
pub async fn require_signed(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let timestamp = request
        .headers()
        .get("x-agent-timestamp")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let signature = request
        .headers()
        .get("x-agent-signature")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();

    if timestamp.is_empty() || signature.is_empty() {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let timestamp_secs = match timestamp.parse::<u64>() {
        Ok(value) => value,
        Err(_) => return Err(StatusCode::UNAUTHORIZED),
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or_default();
    if now.abs_diff(timestamp_secs) > MAX_CLOCK_SKEW_SECS {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let path = request
        .uri()
        .path_and_query()
        .map(|value| value.as_str())
        .unwrap_or("/");
    let payload = format!("{}.{}.{}", timestamp, request.method().as_str(), path);

    let mut mac = Hmac::<Sha256>::new_from_slice(state.config.secret.as_bytes())
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    mac.update(payload.as_bytes());
    let expected = hex::decode(signature).map_err(|_| StatusCode::UNAUTHORIZED)?;
    if mac.verify_slice(&expected).is_err() {
        return Err(StatusCode::UNAUTHORIZED);
    }

    Ok(next.run(request).await)
}

#[cfg(test)]
pub fn sign(secret: &str, method: &str, path: &str, timestamp: u64) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac accepts any key");
    mac.update(format!("{timestamp}.{method}.{path}").as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

#[cfg(test)]
mod tests {
    use super::sign;

    #[test]
    fn signature_is_stable_and_covers_method_and_path() {
        let first = sign("secret", "GET", "/v1/info", 100);
        let second = sign("secret", "GET", "/v1/info", 100);
        assert_eq!(first, second);
        assert_ne!(first, sign("secret", "POST", "/v1/info", 100));
        assert_ne!(first, sign("secret", "GET", "/v1/info?x=1", 100));
        assert_eq!(first.len(), 64);
    }
}
