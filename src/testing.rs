use laravel::Application;
use laravel::foundation::ApplicationBuilder;

/// The schema dump records migration `0001_01_01_000004_seed_email_providers` as
/// already run, so the test databases built from it never execute the seed. Seed
/// the two providers here instead, with the same `ON CONFLICT` guard, so mailer
/// tests start from the state production has.
#[laravel::db::seeder]
async fn email_providers() -> laravel::Result<()> {
    laravel::db::query!(
        r#"INSERT INTO "email_provider" ("provider", "priority", "monthlyLimit", "dailyLimit")
           VALUES ('resend', 1, 3000, 100), ('mailjet', 2, 6000, 200)
           ON CONFLICT ("provider") DO NOTHING"#
    )
    .statement()
    .await?;
    Ok(())
}

/// Create a fresh application for tests, reading `.env.testing` or `.env` with the overrides below.
pub fn create() -> Application {
    configure().create()
}

pub fn configure() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_envs([
            ("APP_ENV", "testing"),
            ("APP_DEBUG", "true"),
            ("BCRYPT_ROUNDS", "4"),
            ("BROADCAST_CONNECTION", "discard"),
            ("CACHE_STORE", "memory"),
            ("FEATURE_STORE", "memory"),
            ("INERTIA_SSR", "false"),
            ("MAIL_MAILER", "log"),
            ("OTEL_SDK_DISABLED", "true"),
            ("QUEUE_CONNECTION", "sync"),
            ("SEARCH_ENGINE", "database"),
            ("SESSION_DRIVER", "memory"),
            ("SMS_SENDER", "log"),
            ("WORKFLOW_STORE", "memory"),
        ])
        .refresh_database()
        .seed_once(email_providers)
}
