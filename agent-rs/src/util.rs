use std::net::SocketAddr;

use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

/// The timestamp shape the Control Plane stores: RFC 3339, UTC.
pub fn now_rfc3339() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_default()
}

/// Accepts both `:8081` (the Go agent's default address shape) and a full
/// `host:port`. A bare port listens on every interface, like Go's `net.Listen`.
pub fn parse_address(value: &str) -> Option<SocketAddr> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(address) = trimmed.parse::<SocketAddr>() {
        return Some(address);
    }
    if let Some(port) = trimmed.strip_prefix(':') {
        if let Ok(port) = port.parse::<u16>() {
            return Some(SocketAddr::from(([0, 0, 0, 0], port)));
        }
    }
    None
}

/// True when the path is an existing regular file.
pub fn is_file(path: &std::path::Path) -> bool {
    std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file())
}

/// The on-demand TLS `ask` URL Caddy stores in its config. A loopback Control
/// Plane URL is rewritten to the host gateway the Caddy container can reach.
pub fn caddy_ask_url(control_plane: &str, token: &str) -> String {
    let base = control_plane.trim_end_matches('/');
    let base = match url::Url::parse(base) {
        Ok(mut parsed) => {
            if matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "::1")) {
                let _ = parsed.set_host(Some("host.docker.internal"));
            }
            parsed.to_string()
        }
        Err(_) => base.to_owned(),
    };
    let token: String = url::form_urlencoded::byte_serialize(token.as_bytes()).collect();

    format!(
        "{}/api/internal/caddy/ask?token={token}",
        base.trim_end_matches('/')
    )
}

/// The `host:port` Caddy dials for the phpMyAdmin sign-in bridge.
pub fn control_plane_upstream(control_plane: &str) -> String {
    let base = control_plane.trim_end_matches('/');
    let Ok(parsed) = url::Url::parse(base) else {
        return String::new();
    };
    let Some(host) = parsed.host_str() else {
        return String::new();
    };
    let host = if matches!(host, "localhost" | "127.0.0.1" | "::1") {
        "host.docker.internal"
    } else {
        host
    };
    let port = parsed.port_or_known_default().unwrap_or(80);

    format!("{host}:{port}")
}
