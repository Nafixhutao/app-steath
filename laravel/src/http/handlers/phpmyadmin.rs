use laravel::auth::Authenticated;
use laravel::axum::http::{HeaderValue, StatusCode, header};
use laravel::axum::response::{Html, IntoResponse, Response};
use laravel::prelude::*;

use crate::models::{Member, User};
use crate::platform::capabilities::{Capability, allows};
use crate::platform::{organization_context, phpmyadmin};

/// Mints the one-time link the console opens in a new tab. A normal browser
/// navigation, because phpMyAdmin's session cookie only exists on its own host.
pub async fn begin(
    user: Authenticated<User>,
    session: Session,
    Params(project_id): Params<String>,
) -> laravel::Result<Redirect> {
    let user = &*user;
    let context = organization_context::require(user, &session).await?;
    require_manage(&context.member)?;

    let url = phpmyadmin::begin(&context.organization.id, &project_id, &user.id).await?;

    Ok(Redirect::to(url))
}

#[laravel::query]
pub struct SsoQuery {
    #[default]
    pub token: String,
}

/// The bridge Caddy rewrites `/_sso` to. It must stay outside `Authenticate`:
/// the browser arrives on the phpMyAdmin origin, and the one-time token is the
/// credential.
pub async fn sso(Query(query): Query<SsoQuery>) -> laravel::Result<Response> {
    match phpmyadmin::bridge(&query.token).await {
        Ok(cookies) => Ok(page(StatusCode::OK, bounce(), cookies)),
        Err(error) => {
            tracing::warn!("phpMyAdmin sign-in bridge failed: {error}");
            Ok(page(StatusCode::UNAUTHORIZED, failure(&error.to_string()), Vec::new()))
        }
    }
}

fn page(status: StatusCode, html: String, cookies: Vec<String>) -> Response {
    let mut response = (status, Html(html)).into_response();

    for cookie in cookies {
        if let Ok(value) = HeaderValue::from_str(&cookie) {
            response.headers_mut().append(header::SET_COOKIE, value);
        }
    }
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));

    response
}

/// A same-origin document first, then a script navigation. A 302 straight to
/// `/index.php` is classified as cross-site, so the browser withholds
/// phpMyAdmin's `SameSite=Strict` cookies and shows the login screen again.
fn bounce() -> String {
    r#"<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>phpMyAdmin</title><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=/index.php">
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;background:#f5f5f5;color:#333;font:15px/1.5 system-ui,sans-serif}p{color:#666}</style>
</head><body><p>Signing in… <a href="/index.php">continue</a></p>
<script>location.replace("/index.php")</script></body></html>"#
        .to_owned()
}

fn failure(message: &str) -> String {
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>phpMyAdmin</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{{margin:0;display:grid;place-items:center;min-height:100vh;background:#0f0f0f;color:#f4f4f5;font:15px/1.5 system-ui,sans-serif}}main{{max-width:32rem;padding:2rem;text-align:center}}p{{color:#a1a1aa}}a{{color:#3ecf8e}}</style>
</head><body><main><h1>Sign-in failed</h1><p>{}</p>
<p><a href="/index.php">Open phpMyAdmin and sign in manually</a></p></main></body></html>"#,
        escape(message)
    )
}

fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn require_manage(member: &Member) -> laravel::Result<()> {
    if allows(&member.role, Capability::Manage) {
        Ok(())
    } else {
        laravel::abort!(403, "Role ini tidak boleh membuka phpMyAdmin.")
    }
}
