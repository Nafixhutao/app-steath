use laravel::testing::prelude::*;

/// The dashboard replaced the framework's welcome page, so the root sends a
/// visitor to the login page and `RedirectIfAuthenticated` forwards a signed-in
/// user on to their home page.
#[laravel::test]
async fn the_root_redirects_to_login(app: Application) {
    app.get("/").await.assert_redirect_to("/login");
}
