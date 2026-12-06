use laravel::auth::{Authenticate, RedirectIfAuthenticated};
use laravel::prelude::*;

use crate::http::handlers::{
    abuse, admin, agent, assistant, auth, backups, caddy, dashboard, databases, deployments, domains,
    environment_variables, invitations, members, organizations, passwords, phpmyadmin, projects, services, settings,
    status, storage, usage, volumes,
};

pub fn routes(route: &mut Router) {
    route.get("/", async || Redirect::to("/login"));

    // Caddy's on-demand TLS permission check. It is internal to the Compose
    // network and authenticates with `AGENT_ASK_TOKEN`, not a session.
    route.get("/api/internal/caddy/ask", caddy::ask);

    route.get("/status", status::show);
    route.get("/abuse-report", abuse::show);
    route.get("/invite/{invitationId}", invitations::show);
    route.post("/abuse-report", abuse::store);

    // Better Auth UI calls a Better-Auth-shaped JSON API. These live in the web
    // group because they use the same session guard and cookies as `/login`.
    route.post("/api/auth/sign-in/email", auth::api_sign_in);
    route.get("/api/auth/get-session", auth::api_session);
    route.post("/api/auth/sign-out", auth::api_sign_out);

    route.middleware(RedirectIfAuthenticated).group(|route| {
        route.get("/login", auth::show_login);
        route.post("/login", auth::store);
        route.get("/auth/{provider}", auth::social_redirect);
        route.get("/auth/{provider}/callback", auth::social_callback);
        route.get("/register", auth::show_register);
        route.post("/register", auth::register);
        route.get("/forgot-password", passwords::show_forgot_password);
        route.post("/forgot-password", passwords::send_reset_link);
        route.get("/reset-password/{token}", passwords::show_reset_password);
        route.post("/reset-password", passwords::reset_password);
    });

    route.middleware(Authenticate).group(|route| {
        route.get("/auth/landing", auth::landing);
        route.get("/dashboard", dashboard::show);
        route.get("/dashboard/databases", databases::index);
        route.get("/dashboard/backups", backups::index);
        route.get("/dashboard/backups/{backupId}/download", backups::download);
        route.post("/dashboard/backups/{backupId}/restore", backups::restore);
        route.get("/dashboard/domains", domains::index);
        route.post("/dashboard/domains", domains::store_organization);
        route.get("/dashboard/usage", usage::index);
        route.get("/dashboard/members", members::index);
        route.post("/dashboard/members/invite", invitations::store);
        route.delete("/dashboard/members/invitations/{invitationId}", invitations::destroy);
        route.post("/invite/{invitationId}/accept", invitations::accept);
        route.get("/dashboard/ai-agent", agent::show);
        route.get("/dashboard/ai-agent/status", agent::status);
        route.get("/dashboard/ai-agent/sessions", agent::index);
        route.post("/dashboard/ai-agent/sessions", agent::store);
        route.get("/dashboard/ai-agent/sessions/{sessionId}", agent::show_session);
        route.delete("/dashboard/ai-agent/sessions/{sessionId}", agent::destroy);
        route.post("/dashboard/ai-agent/sessions/{sessionId}/prompt", agent::prompt);
        route.post("/dashboard/ai-agent/sessions/{sessionId}/interrupt", agent::interrupt);
        route.get("/dashboard/ai-agent/sessions/{sessionId}/diff", agent::diff);
        route.get("/dashboard/ai-agent/sessions/{sessionId}/events", agent::events);
        route.get("/dashboard/settings", settings::index);
        route.post("/dashboard/settings/organization", settings::rename);
        route.post("/dashboard/settings/organization/delete", settings::delete);
        route.patch("/dashboard/members/{memberId}", members::update);
        route.delete("/dashboard/members/{memberId}", members::destroy);
        route.get("/dashboard/organizations", organizations::index);
        route.post("/dashboard/organizations", organizations::store);
        route.get("/dashboard/projects", projects::index);
        route.post("/dashboard/projects", projects::store);
        route.get("/dashboard/projects/{projectId}", projects::show);
        route.patch("/dashboard/projects/{projectId}", projects::update);
        route.delete("/dashboard/projects/{projectId}", projects::destroy);
        route.post("/dashboard/projects/{projectId}/services", services::store);
        route.post("/dashboard/projects/{projectId}/database", databases::store);
        route.post("/dashboard/projects/{projectId}/database/rotate", databases::rotate);
        route.get("/dashboard/projects/{projectId}/database/phpmyadmin", phpmyadmin::begin);
        route.get("/dashboard/projects/{projectId}/database/reveal", databases::reveal);
        route.delete("/dashboard/projects/{projectId}/database", databases::destroy);
        route.post("/dashboard/projects/{projectId}/storage", storage::store);
        route.delete("/dashboard/projects/{projectId}/storage/{bucketId}", storage::destroy);
        route.get(
            "/dashboard/projects/{projectId}/storage/{bucketId}/secret",
            storage::reveal,
        );
        route.get("/dashboard/services", services::index);
        route.get("/dashboard/services/{serviceId}", services::show);
        route.get("/dashboard/services/{serviceId}/logs", services::logs);
        route.post("/dashboard/services/{serviceId}/start", services::start);
        route.post("/dashboard/services/{serviceId}/stop", services::stop);
        route.post("/dashboard/services/{serviceId}/restart", services::restart);
        route.post("/dashboard/services/{serviceId}/volume", volumes::store);
        route.delete("/dashboard/services/{serviceId}/volume", volumes::destroy);
        route.post("/dashboard/services/{serviceId}/domain", domains::store);
        route.post("/dashboard/services/{serviceId}/domain/verify", domains::verify);
        route.delete("/dashboard/services/{serviceId}/domain", domains::destroy);
        route.get(
            "/dashboard/services/{serviceId}/deployments/{deploymentId}",
            deployments::show,
        );
        route.get(
            "/dashboard/services/{serviceId}/deployments/{deploymentId}/logs",
            deployments::logs,
        );
        route.post(
            "/dashboard/services/{serviceId}/deployments/{deploymentId}/redeploy",
            deployments::redeploy,
        );
        route.post(
            "/dashboard/services/{serviceId}/deployments/{deploymentId}/rollback",
            deployments::rollback,
        );
        route.post("/dashboard/services/{serviceId}/deployments", deployments::store);
        route.post(
            "/dashboard/services/{serviceId}/deployments/{deploymentId}/cancel",
            deployments::cancel,
        );
        route.get(
            "/dashboard/services/{serviceId}/environment-variables",
            environment_variables::index,
        );
        route.post(
            "/dashboard/services/{serviceId}/environment-variables",
            environment_variables::store,
        );
        route.patch(
            "/dashboard/services/{serviceId}/environment-variables/{variableId}",
            environment_variables::update,
        );
        route.delete(
            "/dashboard/services/{serviceId}/environment-variables/{variableId}",
            environment_variables::destroy,
        );
        route.post(
            "/dashboard/services/{serviceId}/environment-variables/{variableId}/reveal",
            environment_variables::reveal,
        );
        route.patch("/dashboard/services/{serviceId}", services::update_auto_deploy);
        route.patch("/dashboard/services/{serviceId}/config", services::update_config);
        route.delete("/dashboard/services/{serviceId}", services::destroy);
        route.post("/dashboard/organizations/switch", projects::switch_organization);
        route.get("/admin", admin::show);
        route.get("/admin/users", admin::users);
        route.get("/admin/providers", admin::providers);
        route.get("/admin/usage", admin::usage);
        route.get("/admin/infrastructure", admin::infrastructure);
        route.get("/admin/workers", admin::workers);
        route.get("/admin/runs", admin::runs);
        route.get("/admin/logs", admin::logs);
        route.get("/admin/errors", admin::errors);
        route.get("/admin/incidents", admin::incidents);
        route.post("/admin/incidents", admin::incident_store);
        route.patch("/admin/incidents/{incidentId}", admin::incident_update);
        route.get("/admin/findings", admin::findings);
        route.get("/admin/traces", admin::traces);
        route.get("/admin/abuse-reports", admin::abuse_reports);
        route.patch("/admin/abuse-reports/{reportId}", admin::abuse_update);
        route.post(
            "/admin/suspensions/organizations/{organizationId}",
            admin::organization_suspension,
        );
        route.post("/admin/suspensions/services/{serviceId}", admin::service_suspension);
        route.get("/admin/status", admin::status);
        route.get("/admin/settings", admin::settings);
        route.post("/admin/email/outbox/{emailId}/retry", admin::outbox_retry);
        route.get("/admin/ai-chat", assistant::page);
        route.get("/admin/ai-chat/status", assistant::status);
        route.get("/admin/ai-chat/providers", assistant::providers_list);
        route.post("/admin/ai-chat/providers", assistant::providers_save);
        route.delete("/admin/ai-chat/providers/{providerId}", assistant::providers_delete);
        route.post("/admin/ai-chat/providers/test", assistant::providers_test);
        route.get("/admin/ai-chat/conversations", assistant::conversations_list);
        route.post("/admin/ai-chat/conversations", assistant::conversations_store);
        route.get(
            "/admin/ai-chat/conversations/{conversationId}",
            assistant::conversations_show,
        );
        route.delete(
            "/admin/ai-chat/conversations/{conversationId}",
            assistant::conversations_destroy,
        );
        route.post("/admin/ai-chat/chat", assistant::chat);
    });

    route.post("/logout", auth::destroy);

    route.fallback(async || laravel::abort(404));
}
