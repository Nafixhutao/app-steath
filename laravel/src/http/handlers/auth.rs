use laravel::auth::Auth;
use laravel::hash::{self, Password};
use laravel::inertia::{self, Page, props};
use laravel::model::create;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::str;
use laravel::validation::ValidRequest;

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
