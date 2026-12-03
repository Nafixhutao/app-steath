use laravel::errors::Status;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::platform::abuse;

#[laravel::input]
#[validate(anyone)]
pub struct ReportForm {
    #[validate(required)]
    pub target_url: String,
    #[validate(required)]
    pub category: String,
    #[validate(required)]
    pub description: String,
    pub reporter_email: Option<String>,
    #[validate(required)]
    pub challenge_answer: String,
}

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidReport(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("Anda hanya bisa mengirim tiga laporan per jam.")]
#[status(429)]
pub struct RateLimited;

pub async fn show() -> laravel::Result<Page> {
    Ok(inertia::render("AbuseReport", props! {}))
}

pub async fn store(input: ValidRequest<ReportForm>) -> laravel::Result<Redirect> {
    let request = input.request();
    let ip = request
        .header("x-forwarded-for")
        .and_then(|value| value.split(',').next())
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| request.ip().to_string());

    abuse::create(
        &input.target_url,
        &input.category,
        &input.description,
        input.reporter_email.as_deref(),
        &input.challenge_answer,
        &ip,
    )
    .await?;

    Ok(Redirect::to("/abuse-report?sent=1"))
}
