use laravel::testing::prelude::*;

fn report(description: &str) -> Vec<(&'static str, &str)> {
    vec![
        ("target_url", "https://service.example.com"),
        ("category", "phishing"),
        ("description", description),
        ("challenge_answer", "7"),
    ]
}

#[laravel::test]
async fn the_report_page_is_public(app: Application) -> laravel::Result<()> {
    app.get("/abuse-report")
        .await
        .assert_ok()
        .assert_inertia()
        .component("AbuseReport");

    Ok(())
}

#[laravel::test]
async fn stores_a_report_after_the_spam_challenge(app: Application) -> laravel::Result<()> {
    app.post("/abuse-report")
        .form(report("Phishing login page"))
        .await
        .assert_status(302);

    assert_eq!(
        laravel::db::query!(r#"SELECT count(*) AS "count" FROM "abuse_report""#)
            .scalar::<i64>()
            .await?
            .unwrap_or(0),
        1
    );

    Ok(())
}

#[laravel::test]
async fn rejects_a_wrong_challenge_and_an_invalid_url(app: Application) -> laravel::Result<()> {
    app.post("/abuse-report")
        .form([
            ("target_url", "https://service.example.com"),
            ("category", "spam"),
            ("description", "Spam"),
            ("challenge_answer", "8"),
        ])
        .await
        .assert_status(422);

    app.post("/abuse-report")
        .form([
            ("target_url", "ftp://service.example.com"),
            ("category", "spam"),
            ("description", "Spam"),
            ("challenge_answer", "7"),
        ])
        .await
        .assert_status(422);

    Ok(())
}

#[laravel::test]
async fn limits_one_address_to_three_reports_per_rolling_hour(app: Application) -> laravel::Result<()> {
    for index in 0..3 {
        app.post("/abuse-report")
            .form(report(&format!("Report {index}")))
            .await
            .assert_status(302);
    }

    app.post("/abuse-report")
        .form(report("Report 4"))
        .await
        .assert_status(429);

    Ok(())
}
