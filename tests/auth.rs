use laravel::auth::social;
use laravel::hash;
use laravel::mail;
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Member, Organization, User};

async fn user_with_password(email: &str, password: &str) -> laravel::Result<User> {
    user_with_role(email, password, false).await
}

async fn user_with_role(email: &str, password: &str, platform_admin: bool) -> laravel::Result<User> {
    create!(User {
        id: laravel::str::uuid().to_string(),
        name: "Taylor",
        email: email.to_string(),
        username: Some(email.replace(['@', '.'], "-")),
        display_username: None,
        image: None,
        platform_admin,
        password: Some(hash::make(password).await?),
        remember_token: None,
    })
    .await
}

#[laravel::test]
async fn registration_creates_a_personal_organization(app: Application) -> laravel::Result<()> {
    app.post("/register")
        .form([
            ("username", "phaseone"),
            ("email", "new@example.com"),
            ("password", "secret123"),
            ("password_confirmation", "secret123"),
        ])
        .await
        .assert_redirect_to("/dashboard")
        .assert_authenticated();

    let user = User::first_where(User::email.eq("new@example.com"))
        .await?
        .expect("the user exists");

    assert!(
        user.password
            .as_ref()
            .expect("the password is stored")
            .as_str()
            .starts_with("$2y$")
    );

    let member = Member::first_where(Member::user_id.eq(&user.id))
        .await?
        .expect("the trigger creates a membership");

    assert_eq!(member.role, "owner");

    let organization = Organization::find(member.organization_id.clone())
        .await?
        .expect("the trigger creates a personal Organization");

    assert_eq!(organization.name, "phaseone Organization");

    Ok(())
}

#[laravel::test]
async fn a_registered_user_signs_in_and_out(app: Application) -> laravel::Result<()> {
    let user = user_with_password("taylor@example.com", "secret123").await?;

    app.post("/login")
        .from("/login")
        .form([("email", "taylor@example.com"), ("password", "secret123")])
        .await
        .assert_redirect_to("/dashboard")
        .assert_authenticated_as(&user);

    app.post("/logout")
        .acting_as(&user)
        .await
        .assert_redirect_to("/login")
        .assert_guest();

    Ok(())
}

#[laravel::test]
async fn a_wrong_password_leaves_the_visitor_a_guest(app: Application) -> laravel::Result<()> {
    user_with_password("taylor@example.com", "secret123").await?;

    app.post("/login")
        .from("/login")
        .form([("email", "taylor@example.com"), ("password", "wrong-password")])
        .await
        .assert_redirect_back_with_errors(&["email"])
        .assert_guest();

    Ok(())
}

#[laravel::test]
async fn a_password_reset_link_is_queued_for_a_known_email(app: Application) -> laravel::Result<()> {
    user_with_password("taylor@example.com", "secret123").await?;

    let mail = mail::fake();

    app.post("/forgot-password")
        .from("/forgot-password")
        .form([("email", "taylor@example.com")])
        .await
        .assert_redirect_back();

    mail.assert_queued_where::<laravel::auth::ResetPasswordEmail>(|queued| queued.has_to("taylor@example.com"));

    Ok(())
}

#[laravel::test]
async fn an_unknown_email_gets_no_reset_link(app: Application) {
    let mail = mail::fake();

    app.post("/forgot-password")
        .from("/forgot-password")
        .form([("email", "missing@example.com")])
        .await
        .assert_redirect_back();

    mail.assert_nothing_sent();
}

#[laravel::test]
async fn the_health_endpoint_reports_database_and_migrations(app: Application) {
    app.get("/api/health").await.assert_ok().assert_json(json!({
        "status": "ok",
        "database": "ok",
        "migrations": "ok",
    }));
}

#[laravel::test]
async fn only_a_platform_admin_reaches_the_admin_console(app: Application) -> laravel::Result<()> {
    let admin = user_with_role("admin@example.com", "secret123", true).await?;
    let member = user_with_password("member@example.com", "secret123").await?;

    app.get("/admin").acting_as(&admin).await.assert_ok();

    app.get("/admin").acting_as(&member).await.assert_forbidden();

    Ok(())
}

#[laravel::test]
async fn the_sign_in_api_uses_the_session_guard(app: Application) -> laravel::Result<()> {
    let user = user_with_password("taylor@example.com", "secret123").await?;

    let response = app
        .post("/api/auth/sign-in/email")
        .json(json!({ "email": "taylor@example.com", "password": "secret123" }))
        .await;

    response.assert_status(200);
    assert_eq!(response.json()["user"]["email"], json!("taylor@example.com"));
    response.assert_authenticated_as(&user);

    app.get("/api/auth/get-session")
        .acting_as(&user)
        .await
        .assert_ok()
        .assert_json_fragment(json!({ "user": { "email": "taylor@example.com" } }));

    app.post("/api/auth/sign-out")
        .acting_as(&user)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_guest();

    Ok(())
}

#[laravel::test]
async fn the_sign_in_api_rejects_a_wrong_password(app: Application) -> laravel::Result<()> {
    user_with_password("taylor@example.com", "secret123").await?;

    let response = app
        .post("/api/auth/sign-in/email")
        .json(json!({ "email": "taylor@example.com", "password": "wrong-password" }))
        .await;

    response.assert_status(401);
    assert_eq!(response.json()["code"], json!("INVALID_EMAIL_OR_PASSWORD"));
    response.assert_guest();

    app.get("/api/auth/get-session")
        .await
        .assert_ok()
        .assert_json(json!(null));

    Ok(())
}

#[laravel::test]
async fn the_sign_in_api_keeps_the_role_based_landing(app: Application) -> laravel::Result<()> {
    let admin = user_with_role("admin@example.com", "secret123", true).await?;
    let member = user_with_password("member@example.com", "secret123").await?;

    app.get("/auth/landing")
        .acting_as(&admin)
        .await
        .assert_redirect_to("/admin");

    app.get("/auth/landing")
        .acting_as(&member)
        .await
        .assert_redirect_to("/dashboard");

    Ok(())
}

#[laravel::test]
async fn public_status_page_renders_without_authentication(app: Application) {
    app.get("/status").await.assert_ok();
}

#[laravel::test]
async fn oauth_callback_provisions_verified_user_and_links_existing_email(app: Application) -> laravel::Result<()> {
    let _social = social::fake().with(
        "github",
        social::User::fake("gh-1001")
            .name("Octocat")
            .verified_email("octo@example.com"),
    );

    app.get("/auth/github").await.assert_redirect();

    app.get("/auth/github/callback")
        .await
        .assert_redirect_to("/dashboard")
        .assert_authenticated();

    let created = User::first_where(User::email.eq("octo@example.com"))
        .await?
        .expect("OAuth user created");
    assert!(created.email_verified);

    // Second login from another provider with same verified email links to the same User.
    let _social2 = social::fake().with(
        "google",
        social::User::fake("gg-2002")
            .name("Octocat Google")
            .verified_email("octo@example.com"),
    );
    app.get("/auth/google/callback")
        .await
        .assert_redirect_to("/dashboard")
        .assert_authenticated_as(&created);

    Ok(())
}

#[laravel::test]
async fn oauth_callback_rejects_unverified_email_and_denial(app: Application) -> laravel::Result<()> {
    let _denied = social::fake().denied("github");
    app.get("/auth/github/callback")
        .await
        .assert_redirect_to("/login")
        .assert_guest();

    let _unverified = social::fake().with(
        "github",
        social::User::fake("gh-unverified")
            .name("Unverified")
            .unverified_email("unverified@example.com"),
    );
    app.get("/auth/github/callback")
        .await
        .assert_redirect_to("/login")
        .assert_guest();

    assert!(
        User::first_where(User::email.eq("unverified@example.com"))
            .await?
            .is_none()
    );

    Ok(())
}
