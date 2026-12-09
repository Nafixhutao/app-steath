use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hickory_resolver::TokioResolver;
use hmac::{Hmac, KeyInit, Mac};
use laravel::http::client::{Client, reqwest};
use laravel::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::platform::databases::{self, PhpMyAdminCredentials};
use crate::platform::{audit, secrets};

type HmacSha256 = Hmac<Sha256>;

/// How long a sign-in link stays valid.
pub const TOKEN_TTL_SECONDS: u64 = 60;

/// The one-time link token the console opens on the phpMyAdmin host. The token
/// names a Database, never a password, and is spent on first use.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenPayload {
    database_id: String,
    expires_at: u64,
    nonce: String,
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("This sign-in link is invalid or has expired.")]
#[status(404)]
pub struct InvalidToken;

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

/// The signing key is derived from the platform encryption key, so no extra
/// secret has to be configured and rotating that key invalidates old links.
fn signing_key() -> laravel::Result<HmacSha256> {
    let material = secrets::key_material()?;
    let mut derive = HmacSha256::new_from_slice(b"stealth-phpmyadmin-sso")
        .map_err(|_| laravel::Error::msg("The SSO key is invalid."))?;
    derive.update(&material);
    let derived = derive.finalize().into_bytes();

    HmacSha256::new_from_slice(&derived).map_err(|_| laravel::Error::msg("The SSO key is invalid."))
}

fn sign(body: &str) -> laravel::Result<String> {
    let mut mac = signing_key()?;
    mac.update(body.as_bytes());
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// Issues a signed link token that expires in one minute.
pub fn issue_token(database_id: &str) -> laravel::Result<String> {
    let mut nonce = [0u8; 12];
    getrandom::fill(&mut nonce).map_err(|_| laravel::Error::msg("Failed to create the SSO token."))?;

    let payload = TokenPayload {
        database_id: database_id.to_owned(),
        expires_at: now_seconds() + TOKEN_TTL_SECONDS,
        nonce: URL_SAFE_NO_PAD.encode(nonce),
    };
    let body = URL_SAFE_NO_PAD
        .encode(serde_json::to_vec(&payload).map_err(|_| laravel::Error::msg("The SSO token could not be created."))?);

    Ok(format!("{body}.{}", sign(&body)?))
}

/// Nonces already exchanged for a session. The Control Plane is one process, so
/// this makes a token single-use without extra infrastructure.
fn spent_nonces() -> &'static Mutex<HashMap<String, u64>> {
    static SPENT: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();
    SPENT.get_or_init(|| Mutex::new(HashMap::new()))
}

fn spend_nonce(nonce: &str) -> bool {
    let now = now_seconds();
    let mut spent = spent_nonces().lock().expect("the nonce map is not poisoned");

    spent.retain(|_, expires_at| *expires_at > now);
    if spent.contains_key(nonce) {
        return false;
    }
    spent.insert(nonce.to_owned(), now + TOKEN_TTL_SECONDS);
    true
}

/// Verifies the signature and expiry, then spends the nonce. A malformed,
/// tampered, expired, or already used token gets the same answer.
fn consume_token(token: &str) -> laravel::Result<TokenPayload> {
    let Some(separator) = token.rfind('.') else {
        return Err(InvalidToken.into());
    };
    let body = &token[..separator];
    let provided = URL_SAFE_NO_PAD
        .decode(&token[separator + 1..])
        .map_err(|_| laravel::Error::from(InvalidToken))?;

    let payload: TokenPayload = serde_json::from_slice(
        &URL_SAFE_NO_PAD
            .decode(body)
            .map_err(|_| laravel::Error::from(InvalidToken))?,
    )
    .map_err(|_| laravel::Error::from(InvalidToken))?;

    let mut mac = signing_key()?;
    mac.update(body.as_bytes());
    mac.verify_slice(&provided)
        .map_err(|_| laravel::Error::from(InvalidToken))?;

    if payload.expires_at <= now_seconds() || !spend_nonce(&payload.nonce) {
        return Err(InvalidToken.into());
    }

    Ok(payload)
}

/// Mints the link the console opens in a new tab. The audit row is written
/// before the browser leaves, so a sign-in always has an actor.
pub async fn begin(organization_id: &str, project_id: &str, actor_user_id: &str) -> laravel::Result<String> {
    let credentials = databases::php_my_admin_credentials_for_project(organization_id, project_id).await?;

    let token = issue_token(&credentials.database_id)?;

    audit::record(
        "database.phpmyadmin_signed_in",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": project_id,
            "databaseId": credentials.database_id,
        }),
    )
    .await?;

    Ok(format!(
        "https://{}/_sso?token={}",
        credentials.hostname,
        url::form_urlencoded::byte_serialize(token.as_bytes()).collect::<String>()
    ))
}

/// The sign-in bridge behind Caddy's `/_sso` rewrite. It runs on the phpMyAdmin
/// hostname because phpMyAdmin's cookies are `__Secure-` and same-origin.
pub async fn bridge(token: &str) -> laravel::Result<Vec<String>> {
    let payload = consume_token(token)?;
    let credentials = databases::php_my_admin_credentials_for_database(&payload.database_id)
        .await?
        .ok_or(InvalidToken)?;

    sign_in(&credentials).await
}

/// Logs in server-side and returns phpMyAdmin's own `Set-Cookie` values, with
/// their attributes intact. The password never reaches the browser.
async fn sign_in(credentials: &PhpMyAdminCredentials) -> laravel::Result<Vec<String>> {
    let (host, port) = dial()?;
    let address = resolve(&host, port).await?;
    let hostname = credentials.hostname.clone();
    let sni = hostname.clone();

    let client = Client::new().timeout(15.seconds()).configure_transport(move |builder| {
        // The login answers 302 with the auth cookies; following it would
        // hide both the status and the `Set-Cookie` we forward.
        builder
            .redirect(reqwest::redirect::Policy::none())
            .danger_accept_invalid_certs(true)
            .resolve(&sni, address)
    });
    let base = client.base_url(format!("https://{hostname}"));

    let page = base.get("/index.php").await.map_err(|error| {
        laravel::abort_with(
            laravel::http::StatusCode::BAD_GATEWAY,
            format!("phpMyAdmin GET {host}:{port} ({address}) failed: {error}"),
        )
    })?;
    if !page.successful() {
        return Err(laravel::abort_with(
            laravel::http::StatusCode::BAD_GATEWAY,
            format!("phpMyAdmin GET menjawab {}.", page.status()),
        ));
    }
    let html = page.text().into_owned();
    let token = hidden_input(&html, "token").ok_or_else(|| {
        laravel::abort_with(
            laravel::http::StatusCode::BAD_GATEWAY,
            "phpMyAdmin did not send the login form token.",
        )
    })?;
    let set_session = hidden_input(&html, "set_session").ok_or_else(|| {
        laravel::abort_with(
            laravel::http::StatusCode::BAD_GATEWAY,
            "phpMyAdmin did not send set_session.",
        )
    })?;

    let jar = cookie_pairs(page.headers());
    let login = base
        .post("/index.php?route=/")
        .header("referer", format!("https://{hostname}/index.php"))
        .form([
            ("pma_username", credentials.username.as_str()),
            ("pma_password", credentials.password.as_str()),
            ("server", "1"),
            ("target", "index.php"),
            ("token", token.as_str()),
            ("set_session", set_session.as_str()),
        ]);

    let login = if jar.is_empty() {
        login.await
    } else {
        login.header("cookie", jar.join("; ")).await
    };
    let login = login.map_err(|error| {
        laravel::abort_with(
            laravel::http::StatusCode::BAD_GATEWAY,
            format!("phpMyAdmin POST failed: {error}"),
        )
    })?;

    let cookies = login
        .headers()
        .get_all("set-cookie")
        .iter()
        .filter_map(|value| value.to_str().ok().map(str::to_owned))
        .collect::<Vec<_>>();

    let authed = cookies
        .iter()
        .any(|cookie| cookie.starts_with("__Secure-pmaAuth-1_https="));
    if login.status().as_u16() != 302 || !authed {
        let names = cookies
            .iter()
            .filter_map(|cookie| cookie.split('=').next())
            .collect::<Vec<_>>()
            .join(",");
        return Err(laravel::abort_with(
            laravel::http::StatusCode::BAD_GATEWAY,
            format!("Login ditolak: status {}, cookie [{}].", login.status(), names),
        ));
    }

    Ok(dedupe_cookies(cookies))
}

/// One hidden input value from phpMyAdmin's login form. Attributes are written
/// as `name="…" value="…"` on the same element.
fn hidden_input(html: &str, name: &str) -> Option<String> {
    let needle = format!("name=\"{name}\"");
    let rest = &html[html.find(&needle)? + needle.len()..];
    let marker = "value=\"";
    let value = &rest[rest.find(marker)? + marker.len()..];

    Some(value[..value.find('"')?].to_owned())
}

/// The `name=value` pairs from a response, for the next request in the flow.
/// phpMyAdmin can set the same session cookie more than once; a browser keeps
/// the last value, and sending both would let PHP pick the stale one when it
/// validates `set_session`.
fn cookie_pairs(headers: &laravel::http::HeaderMap) -> Vec<String> {
    let mut by_name: Vec<(String, String)> = Vec::new();

    for pair in headers
        .get_all("set-cookie")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .filter_map(|cookie| cookie.split(';').next())
    {
        let Some(name) = pair.split('=').next() else {
            continue;
        };
        by_name.retain(|(existing, _)| existing != name);
        by_name.push((name.to_owned(), pair.to_owned()));
    }

    by_name.into_iter().map(|(_, pair)| pair).collect()
}

/// Keeps the last `Set-Cookie` per name, preserving order. phpMyAdmin emits its
/// session cookie more than once; a browser keeps the last value per name.
fn dedupe_cookies(cookies: Vec<String>) -> Vec<String> {
    let mut by_name: Vec<(String, String)> = Vec::new();

    for cookie in cookies {
        let Some(name) = cookie.split('=').next() else {
            continue;
        };
        by_name.retain(|(existing, _)| existing != name);
        by_name.push((name.to_owned(), cookie));
    }

    by_name.into_iter().map(|(_, cookie)| cookie).collect()
}

/// Where the Control Plane dials phpMyAdmin. It goes through Caddy so the login
/// sees HTTPS and the public host, which is what makes phpMyAdmin name its
/// cookies `__Secure-*_https`.
fn dial() -> laravel::Result<(String, u16)> {
    let configured = std::env::var("PHPMYADMIN_INTERNAL_URL")
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "https://caddy:443".to_owned());

    let url = url::Url::parse(&configured).map_err(|_| laravel::Error::msg("PHPMYADMIN_INTERNAL_URL is invalid."))?;
    let host = url
        .host_str()
        .ok_or_else(|| laravel::Error::msg("PHPMYADMIN_INTERNAL_URL has no host."))?
        .to_owned();
    let port = url.port().unwrap_or(if url.scheme() == "https" { 443 } else { 80 });

    Ok((host, port))
}

async fn resolve(host: &str, port: u16) -> laravel::Result<SocketAddr> {
    let resolver = TokioResolver::builder_tokio()
        .map_err(|_| laravel::Error::msg("The DNS resolver is unavailable."))?
        .build()
        .map_err(|_| laravel::Error::msg("The DNS resolver is unavailable."))?;
    let addresses = resolver
        .lookup_ip(host)
        .await
        .map_err(|_| laravel::Error::msg(format!("Host {host} cannot be resolved.")))?;

    addresses
        .iter()
        .next()
        .map(|address| SocketAddr::new(address, port))
        .ok_or_else(|| laravel::Error::msg(format!("Host {host} has no address.")))
}
