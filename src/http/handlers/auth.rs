use laravel::auth::social;
use laravel::auth::{Auth, Authenticated};
use laravel::db;
use laravel::hash::{self, Password};
use laravel::inertia::{self, Page, props};
use laravel::model::create;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::str;
use laravel::validation::{InvalidInput, ValidRequest};
use serde_json::{Value, json};

use crate::models::User;
use crate::platform::platform_admin;

#[laravel::input]
#[validate(anyone)]
pub struct LoginInput {
    #[transform(lowercase)]
    #[validate(required, email)]
    pub email: String,
    #[validate(required)]
    pub password: Password,
    /// The "Remember me on this device" checkbox. Unchecked fields are absent
    /// from the form body, so the default is a session-only login.
    #[serde(default)]
    pub remember: bool,
}

#[laravel::input]
#[validate(anyone)]
pub struct ApiLoginInput {
    #[transform(lowercase)]
    #[validate(required, email)]
    pub email: String,
    #[validate(required)]
    pub password: Password,
    #[serde(default, rename = "rememberMe")]
    pub remember_me: bool,
}

#[laravel::input]
#[validate(anyone)]
pub struct RegisterInput {
    #[validate(required, min_length(3), max_length(30))]
    pub username: String,
    #[transform(lowercase)]
    #[validate(required, email, unique(User::email))]
    pub email: String,
    #[validate(required, password, confirmed)]
    pub password: Password,
}

#[laravel::auth::page(login)]
pub async fn show_login() -> Page {
    let social = &laravel::config().social;
    let mut oauth_providers = Vec::new();
    if social.client("google").is_some() {
        oauth_providers.push("google");
    }
    if social.client("github").is_some() {
        oauth_providers.push("github");
    }

    inertia::render("Auth/Login", props! { oauth_providers })
}

pub async fn social_redirect(Params(provider): Params<social::Provider>) -> laravel::Result<Redirect> {
    if !matches!(provider.as_str(), "google" | "github") {
        laravel::abort!(404);
    }

    social::redirect(provider)
}

pub async fn social_callback(
    auth: Auth<User>,
    Params(provider): Params<social::Provider>,
) -> laravel::Result<Redirect> {
    let provider_name = provider.as_str().to_owned();
    if !matches!(provider_name.as_str(), "google" | "github") {
        laravel::abort!(404);
    }

    let profile = match social::user(provider).await {
        Ok(profile) => profile,
        Err(social::Error::Denied | social::Error::InvalidState) => {
            return Ok(
                Redirect::to("/login").with("status", "The OAuth login was cancelled or the login session expired.")
            );
        }
        Err(error) => return Err(error.into()),
    };

    let account_id = profile.id.clone();
    let existing_user_id = db::query!(
        r#"SELECT "userId" FROM "account"
           WHERE "providerId" = {provider_name} AND "accountId" = {account_id}
           LIMIT 1"#
    )
    .scalar::<String>()
    .await?;

    let user = if let Some(user_id) = existing_user_id {
        User::find(user_id).await?.or_abort(404)?
    } else {
        let Some(verified_email) = profile
            .verified_email()
            .map(str::trim)
            .filter(|email| !email.is_empty())
            .map(str::to_lowercase)
        else {
            return Ok(Redirect::to("/login").with("status", "This OAuth account has no verified email address."));
        };

        let existing_by_email = User::first_where(User::email.eq(&verified_email)).await?;
        let user = if let Some(mut existing) = existing_by_email {
            if !existing.email_verified {
                laravel::model::update!(existing { email_verified: true }).await?;
            }
            existing
        } else {
            let username =
                unique_oauth_username(profile.nickname.as_deref(), profile.name.as_deref(), &verified_email).await?;
            let display_name = profile
                .name
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .unwrap_or(&username)
                .to_owned();
            let admin = platform_admin::is_platform_admin(&verified_email);
            let avatar = profile.avatar.clone();
            let created_id = str::uuid().to_string();

            db::query!(
                r#"INSERT INTO "user"
                     ("id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt",
                      "username", "displayUsername", "platformAdmin")
                   VALUES ({created_id}, {display_name}, {verified_email}, true, {avatar}, now(), now(),
                           {username}, {username}, {admin})"#
            )
            .statement()
            .await?;

            User::find(created_id).await?.or_abort(500)?
        };

        let user_id = user.id.clone();
        let row_id = str::uuid().to_string();
        db::query!(
            r#"INSERT INTO "account"
                 ("id", "accountId", "providerId", "userId", "createdAt", "updatedAt")
               VALUES ({row_id}, {account_id}, {provider_name}, {user_id}, now(), now())"#
        )
        .statement()
        .await?;

        user
    };

    auth.login(&user).await?;

    Ok(Redirect::to(landing_path(&user)))
}

async fn unique_oauth_username(nickname: Option<&str>, name: Option<&str>, email: &str) -> laravel::Result<String> {
    let raw = nickname
        .or(name)
        .unwrap_or_else(|| email.split('@').next().unwrap_or("user"));
    let base: String = raw
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(22)
        .collect();
    let base = if base.len() < 3 { "user".to_owned() } else { base };

    let mut candidate = base.clone();
    for attempt in 0..8 {
        let taken = db::query!(r#"SELECT 1 FROM "user" WHERE "username" = {candidate} LIMIT 1"#)
            .scalar::<i32>()
            .await?
            .is_some();
        if !taken {
            return Ok(candidate);
        }
        let suffix = str::random(4).to_ascii_lowercase();
        candidate = format!("{base}-{suffix}");
        let _ = attempt;
    }

    Ok(format!("user-{}", str::random(8).to_ascii_lowercase()))
}

pub async fn show_register() -> Page {
    inertia::render("Auth/Register", props! {})
}

pub async fn store(auth: Auth<User>, login: ValidRequest<LoginInput>) -> laravel::Result<Redirect> {
    let limit = Limit::per_minute(5);
    let key = format!("login:{}|{}", login.email, login.request().ip());

    rate_limit::check(&key, limit).await??;

    let user = match auth
        .attempt(&login.email, &login.password)
        .remember(login.remember)
        .await
    {
        Ok(user) => user,
        Err(error) => {
            rate_limit::hit(&key, limit).await?;

            // The sign-in screen is Indonesian end to end, so a failed attempt
            // answers in the same language instead of the guard's English copy.
            if error.downcast_ref::<InvalidInput>().is_some() {
                return Err(InvalidInput::new()
                    .with("email", "Email or password is incorrect.")
                    .into());
            }

            return Err(error);
        }
    };

    rate_limit::clear(&key).await?;

    Ok(Redirect::to(landing_path(&user)))
}

/// Email/password sign-in for the Better Auth UI client. Better Auth UI expects
/// a JSON API at `/api/auth`, so this mirrors its `sign-in/email` response while
/// delegating the actual check to the same session guard as the Inertia form.
pub async fn api_sign_in(auth: Auth<User>, login: ValidRequest<ApiLoginInput>) -> laravel::Result<Response> {
    let limit = Limit::per_minute(5);
    let key = format!("login:{}|{}", login.email, login.request().ip());

    rate_limit::check(&key, limit).await??;

    let user = match auth
        .attempt(&login.email, &login.password)
        .remember(login.remember_me)
        .await
    {
        Ok(user) => user,
        Err(error) if error.downcast_ref::<InvalidInput>().is_some() => {
            rate_limit::hit(&key, limit).await?;
            return Ok(Response::new((
                StatusCode::UNAUTHORIZED,
                Json(json!({
                    "code": "INVALID_EMAIL_OR_PASSWORD",
                    "message": "Email or password is incorrect.",
                })),
            )));
        }
        Err(error) => return Err(error),
    };

    rate_limit::clear(&key).await?;

    Ok(Response::new(Json(json!({
        "redirect": false,
        "token": "",
        "user": auth_user(&user),
    }))))
}

/// The current session in the shape Better Auth UI's `getSession` expects. The
/// Rust session guard remains the source of truth; the session id is the user
/// id because the platform does not expose an opaque session row.
pub async fn api_session(auth: Auth<User>) -> laravel::Result<Json<Value>> {
    let Some(user) = auth.user().await? else {
        return Ok(Json(Value::Null));
    };

    Ok(Json(json!({
        "session": auth_session(&user),
        "user": auth_user(&user),
    })))
}

pub async fn api_sign_out(auth: Auth<User>) -> laravel::Result<Json<Value>> {
    auth.logout().await?;

    Ok(Json(json!({ "success": true })))
}

/// Better Auth UI navigates to a fixed `redirectTo`, but this application sends
/// platform admins to `/admin` and everyone else to `/dashboard`.
pub async fn landing(user: Authenticated<User>) -> Redirect {
    Redirect::to(landing_path(&user))
}

pub async fn register(auth: Auth<User>, Valid(input): Valid<RegisterInput>) -> laravel::Result<Redirect> {
    let username = input.username.trim().to_string();
    let password = hash::make(&input.password).await?;

    let user = create!(User {
        id: str::uuid().to_string(),
        name: username.clone(),
        email: input.email.clone(),
        username: Some(username.clone()),
        display_username: Some(username.clone()),
        image: None,
        platform_admin: platform_admin::is_platform_admin(&input.email),
        password: Some(password),
        remember_token: None,
    })
    .await?;

    auth.login(&user).await?;

    Ok(Redirect::to(landing_path(&user)))
}

pub async fn destroy(auth: Auth<User>) -> laravel::Result<Redirect> {
    auth.logout().await?;

    Ok(Redirect::to("/login"))
}

fn landing_path(user: &User) -> &'static str {
    if user.is_platform_admin() {
        "/admin"
    } else {
        "/dashboard"
    }
}

fn auth_user(user: &User) -> Value {
    json!({
        "id": &user.id,
        "name": &user.name,
        "email": &user.email,
        "emailVerified": user.email_verified,
        "image": &user.image,
        "createdAt": user.created_at.to_string(),
        "updatedAt": user.updated_at.to_string(),
    })
}

fn auth_session(user: &User) -> Value {
    json!({
        "id": &user.id,
        "userId": &user.id,
        "expiresAt": Value::Null,
        "createdAt": user.created_at.to_string(),
        "updatedAt": user.updated_at.to_string(),
    })
}
