use laravel::auth::{Auth, Passwords};
use laravel::hash::Password;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::User;
use crate::platform::mailer;

#[laravel::input]
#[validate(anyone)]
pub struct ForgotPassword {
    #[transform(lowercase)]
    #[validate(required, email)]
    pub email: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct ResetPassword {
    #[validate(required)]
    pub token: String,
    #[transform(lowercase)]
    #[validate(required, email)]
    pub email: String,
    #[validate(required, password, confirmed)]
    pub password: Password,
}

#[laravel::query]
pub struct ResetLink {
    #[default]
    pub email: String,
}

pub async fn show_forgot_password() -> Page {
    inertia::render("Auth/ForgotPassword", props! {})
}

pub async fn send_reset_link(
    passwords: Passwords<User>,
    Valid(form): Valid<ForgotPassword>,
) -> laravel::Result<Redirect> {
    if mailer::has_enabled_provider().await? {
        let email = form.email.clone();
        passwords
            .send_reset_link_with(&form.email, async move |user, token| {
                let base = std::env::var("APP_URL").unwrap_or_else(|_| "http://localhost".to_owned());
                let mut reset_url = url::Url::parse(&format!("{}/reset-password/{token}", base.trim_end_matches('/')))
                    .map_err(|error| laravel::Error::msg(error.to_string()))?;
                reset_url.query_pairs_mut().append_pair("email", &email);
                mailer::enqueue_password_reset(&user.email, reset_url.as_str()).await?;
                Ok(())
            })
            .await?;
    } else {
        passwords.send_reset_link(&form.email).await?;
    }

    Ok(Redirect::back().with("status", "If that email has an account, a reset link has been sent."))
}

#[laravel::auth::page(reset_password)]
pub async fn show_reset_password(Params(token): Params<String>, Query(ResetLink { email }): Query<ResetLink>) -> Page {
    inertia::render("Auth/ResetPassword", props! { token => token, email => email })
}

pub async fn reset_password(
    passwords: Passwords<User>,
    auth: Auth<User>,
    Valid(form): Valid<ResetPassword>,
) -> laravel::Result<Redirect> {
    let user = passwords.reset(&form.email, &form.token, &form.password).await?;

    auth.login(&user).await?;

    Ok(Redirect::to("/dashboard"))
}
