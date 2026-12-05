use laravel::auth::{Auth, Authenticated};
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
    inertia::render("Auth/Login", props! {})
}

pub async fn show_register() -> Page {
    inertia::render("Auth/Register", props! {})
}

pub async fn store(auth: Auth<User>, login: ValidRequest<LoginInput>) -> laravel::Result<Redirect> {
    let limit = Limit::per_minute(5);
    let key = format!("login:{}|{}", login.email, login.request().ip());

    rate_limit::check(&key, limit).await??;

    let user = match auth.attempt(&login.email, &login.password).await {
        Ok(user) => user,
        Err(error) => {
            rate_limit::hit(&key, limit).await?;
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
                    "message": "Email atau password salah.",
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
