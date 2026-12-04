use laravel::foundation::ApplicationBuilder;
use laravel::{Application, inertia};

use crate::http::middleware::{HandleInertiaRequests, example_middleware};
use crate::routes;
use crate::services::Users;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(laravel::db::migrations!("database/migrations"))
        .with_schema(laravel::db::schema!("database/schema"))
        .with_auth(|auth, _| {
            auth.session::<Users>();
        })
        .with_routing(|routing, _| {
            routing
                .web(routes::web::routes)
                .api(routes::api::routes)
                .channels(routes::channels::routes)
                .health("/up");
        })
        .with_middleware(|middleware, _| {
            // The public dashboard is the only browser origin, but in-network
            // clients call the same app by Compose service name: the Node Agent
            // posts heartbeats to `http://control-plane:3000`, and that host
            // must pass TrustHosts alongside `APP_URL`.
            middleware.trust_hosts(trusted_hosts());

            middleware.web(|web| {
                web.append(inertia::middleware(HandleInertiaRequests))
                    .append(example_middleware);
            });
        })
}

fn trusted_hosts() -> Vec<String> {
    let mut hosts = vec![
        "control-plane".to_owned(),
        "localhost".to_owned(),
        "127.0.0.1".to_owned(),
    ];

    if let Ok(app_url) = std::env::var("APP_URL") {
        let without_scheme = app_url.split_once("://").map_or(app_url.as_str(), |(_, rest)| rest);
        let host = without_scheme.split(['/', ':']).next().unwrap_or_default();
        if !host.is_empty() {
            hosts.push(host.to_ascii_lowercase());
            hosts.push(format!("*.{}", host.to_ascii_lowercase()));
        }
    }

    // phpMyAdmin answers on its own Platform Domain host, but Caddy rewrites
    // only its `/_sso` bridge to this app. The Host it forwards must pass the
    // same check as the console host.
    if let Ok(domain) = std::env::var("PLATFORM_DOMAIN") {
        let domain = domain.trim().trim_matches('.');
        if !domain.is_empty() {
            hosts.push(format!("pma.{domain}").to_ascii_lowercase());
        }
    }

    hosts
}

pub fn create() -> Application {
    configure().create()
}
