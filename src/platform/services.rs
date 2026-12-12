use laravel::db::{self, col};
use laravel::model::create;
use laravel::prelude::*;
use laravel::str;
use laravel::time::Timestamp;
use serde::Serialize;

use crate::config::platform::Platform;
use crate::models::{Project, Service};
use crate::platform::audit;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::quota;
use crate::platform::slug::{MAX_SLUG_LENGTH, slugify};

const MAX_NAME_LENGTH: usize = 80;
const MAX_BRANCH_LENGTH: usize = 120;
const MAX_PATH_LENGTH: usize = 200;
const DEFAULT_BRANCH: &str = "main";
const DEFAULT_DOCKERFILE_PATH: &str = "Dockerfile";
const DEFAULT_CONTAINER_PORT: i32 = 3000;
const HOSTNAME_SHORT_ID_LENGTH: usize = 6;
const HOSTNAME_ATTEMPTS: usize = 5;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceSummary {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub slug: String,
    pub repo_url: String,
    pub branch: String,
    pub dockerfile_path: String,
    pub container_port: i32,
    pub health_path: Option<String>,
    pub status: String,
    pub platform_hostname: String,
    pub url: String,
    pub cpu_limit: f64,
    pub memory_limit_mb: i32,
    pub auto_deploy: bool,
    pub needs_redeploy: bool,
    pub preview_of_service_id: Option<String>,
    pub preview_expires_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl From<Service> for ServiceSummary {
    fn from(service: Service) -> Self {
        let url = format!("https://{}", service.platform_hostname);

        Self {
            id: service.id,
            project_id: service.project_id,
            name: service.name,
            slug: service.slug,
            repo_url: service.repo_url,
            branch: service.branch,
            dockerfile_path: service.dockerfile_path,
            container_port: service.container_port,
            health_path: service.health_path,
            status: service.status,
            platform_hostname: service.platform_hostname,
            url,
            cpu_limit: service.cpu_limit.to_f64().unwrap_or(0.5),
            memory_limit_mb: service.memory_limit_mb,
            auto_deploy: service.auto_deploy,
            needs_redeploy: false,
            preview_of_service_id: service.preview_of_service_id,
            preview_expires_at: service.preview_expires_at,
            created_at: service.created_at,
            updated_at: service.updated_at,
        }
    }
}

pub fn validate_name(value: &str) -> laravel::Result<String> {
    let name = value.trim();
    if name.is_empty() {
        return Err(invalid("The Service name is required."));
    }
    if name.chars().count() > MAX_NAME_LENGTH {
        return Err(invalid(format!(
            "The Service name must be at most {MAX_NAME_LENGTH} characters."
        )));
    }
    Ok(name.to_owned())
}

fn is_public_ipv4(ip: std::net::Ipv4Addr) -> bool {
    let octets = ip.octets();
    let is_cgnat = octets[0] == 100 && (octets[1] & 0xc0) == 64;
    !ip.is_loopback()
        && !ip.is_private()
        && !ip.is_link_local()
        && !ip.is_unspecified()
        && !ip.is_broadcast()
        && !ip.is_multicast()
        && !ip.is_documentation()
        && !is_cgnat
}

pub(crate) fn is_public_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => is_public_ipv4(v4),
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_public_ipv4(mapped);
            }
            !v6.is_loopback()
                && !v6.is_unspecified()
                && !v6.is_multicast()
                && !v6.is_unique_local()
                && !v6.is_unicast_link_local()
        }
    }
}

fn is_rebind_wildcard_domain(domain: &str) -> bool {
    const BLOCKED_SUFFIXES: [&str; 6] = ["nip.io", "sslip.io", "xip.io", "localtest.me", "lvh.me", "traefik.me"];
    BLOCKED_SUFFIXES
        .iter()
        .any(|suffix| domain == *suffix || domain.ends_with(&format!(".{suffix}")))
}

fn is_public_domain(domain: &str) -> bool {
    let normalized = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    !normalized.is_empty()
        && normalized != "localhost"
        && !normalized.ends_with(".localhost")
        && !normalized.ends_with(".local")
        && !normalized.ends_with(".internal")
        && !is_rebind_wildcard_domain(&normalized)
        && normalized.contains('.')
}

/// Resolves the repository hostname right before connecting so a domain whose
/// DNS records point to loopback, link-local metadata, or private ranges cannot
/// trigger SSRF via `git`.
pub async fn ensure_public_repo_url(raw: &str) -> laravel::Result<()> {
    let validated = validate_repo_url(raw)?;
    let url = url::Url::parse(&validated).map_err(|_| invalid("The Repository URL is invalid."))?;
    let port = url.port_or_known_default().unwrap_or(443);

    match url.host() {
        Some(url::Host::Ipv4(ip)) => {
            if !is_public_ip(std::net::IpAddr::V4(ip)) {
                return Err(invalid("The Repository URL must point at a public host."));
            }
        }
        Some(url::Host::Ipv6(ip)) => {
            if !is_public_ip(std::net::IpAddr::V6(ip)) {
                return Err(invalid("The Repository URL must point at a public host."));
            }
        }
        Some(url::Host::Domain(domain)) => {
            if let Ok(addresses) = tokio::net::lookup_host((domain, port)).await {
                for address in addresses {
                    if !is_public_ip(address.ip()) {
                        return Err(invalid("The Repository URL resolves to a private network address."));
                    }
                }
            }
        }
        None => return Err(invalid("The Repository URL is invalid.")),
    }

    Ok(())
}

pub fn validate_repo_url(value: &str) -> laravel::Result<String> {
    let raw = value.trim();
    if raw.is_empty() {
        return Err(invalid("The Repository URL is required."));
    }

    let url = url::Url::parse(raw).map_err(|_| invalid("The Repository URL is invalid."))?;

    if url.scheme() != "https" {
        return Err(invalid("The Repository URL must use HTTPS."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(invalid("The Repository URL must not contain credentials."));
    }

    let public_host = match url.host() {
        Some(url::Host::Domain(domain)) => is_public_domain(domain),
        Some(url::Host::Ipv4(ip)) => is_public_ip(std::net::IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => is_public_ip(std::net::IpAddr::V6(ip)),
        None => false,
    };
    if !public_host {
        return Err(invalid("The Repository URL must point at a public host."));
    }

    if url.query().is_some() || url.fragment().is_some() {
        return Err(invalid("The Repository URL must not contain a query or fragment."));
    }

    Ok(url.to_string())
}

pub fn validate_branch(value: Option<&str>) -> laravel::Result<String> {
    let Some(raw) = value.map(str::trim).filter(|branch| !branch.is_empty()) else {
        return Ok(DEFAULT_BRANCH.to_owned());
    };

    let valid = raw.len() <= MAX_BRANCH_LENGTH
        && raw
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._/-".contains(character))
        && !raw.starts_with('-')
        && !raw.starts_with('/')
        && !raw.ends_with('/')
        && !raw.contains("..")
        && !raw.ends_with(".lock")
        && !raw.contains("//");

    if !valid {
        return Err(invalid("The branch name is invalid."));
    }

    Ok(raw.to_owned())
}

pub fn validate_dockerfile_path(value: Option<&str>) -> laravel::Result<String> {
    let Some(raw) = value.map(str::trim).filter(|path| !path.is_empty()) else {
        return Ok(DEFAULT_DOCKERFILE_PATH.to_owned());
    };

    let valid = raw.len() <= MAX_PATH_LENGTH
        && !raw.starts_with('/')
        && !raw.split('/').any(|segment| segment == "..")
        && raw
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._/-".contains(character));

    if !valid {
        return Err(invalid(
            "The Dockerfile path must be relative and contain only letters, digits, dots, hyphens, and slashes.",
        ));
    }

    Ok(raw.to_owned())
}

pub fn validate_container_port(value: Option<i32>) -> laravel::Result<i32> {
    match value {
        None => Ok(DEFAULT_CONTAINER_PORT),
        Some(port) if (1..=65535).contains(&port) => Ok(port),
        Some(_) => Err(invalid("The container port must be between 1 and 65535.")),
    }
}

pub fn validate_health_path(value: Option<&str>) -> laravel::Result<Option<String>> {
    let Some(raw) = value.map(str::trim).filter(|path| !path.is_empty()) else {
        return Ok(None);
    };

    if raw.len() > MAX_PATH_LENGTH || !raw.starts_with('/') || raw.chars().any(char::is_whitespace) {
        return Err(invalid(
            "The health path must start with / and must not contain spaces.",
        ));
    }

    Ok(Some(raw.to_owned()))
}

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidInput(message.into()))
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidInput(pub String);

async fn require_project(organization_id: &str, project_id: &str) -> laravel::Result<Project> {
    Project::query()
        .filter(Project::organization_id.eq(organization_id))
        .filter(Project::id.eq(project_id))
        .first()
        .await?
        .or_abort(404)
}

pub async fn needs_redeploy(service_id: &str) -> laravel::Result<bool> {
    let value = db::query!(
        r#"SELECT EXISTS (
             SELECT 1 FROM "deployment" rd
             WHERE rd."serviceId" = {service_id} AND rd."status" = 'running'
           ) AND (
             SELECT s."envRevision" > COALESCE((
               SELECT rd."envRevision" FROM "deployment" rd
               WHERE rd."serviceId" = {service_id} AND rd."status" = 'running'
               ORDER BY rd."finishedAt" DESC NULLS LAST, rd."id" DESC
               LIMIT 1
             ), 0)
             FROM "service" s WHERE s."id" = {service_id}
           )"#
    )
    .scalar::<bool>()
    .await?;

    Ok(value.unwrap_or(false))
}

async fn summarize(service: Service) -> laravel::Result<ServiceSummary> {
    let mut summary = ServiceSummary::from(service);
    summary.needs_redeploy = needs_redeploy(&summary.id).await?;
    Ok(summary)
}

pub async fn list(organization_id: &str, project_id: &str) -> laravel::Result<Vec<ServiceSummary>> {
    require_project(organization_id, project_id).await?;

    let services = Service::query()
        .filter(Service::project_id.eq(project_id))
        .filter(Service::preview_of_service_id.is_null())
        .order_by(Service::created_at)
        .order_by(Service::id)
        .get()
        .await?;

    let mut summaries = Vec::with_capacity(services.len());
    for service in services {
        summaries.push(summarize(service).await?);
    }

    Ok(summaries)
}

pub async fn get(organization_id: &str, service_id: &str) -> laravel::Result<ServiceSummary> {
    let service = db::query!(
        r#"SELECT s.* FROM "service" s
           JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id} AND s."id" = {service_id}"#
    )
    .select_one_as::<Service>()
    .await?
    .or_abort(404)?;

    summarize(service).await
}

fn platform_hostname(slug: &str, short_id: &str) -> String {
    let domain = laravel::config()
        .section::<Platform>()
        .platform_domain
        .trim()
        .trim_matches('.')
        .to_owned();
    let domain = if domain.is_empty() {
        "localhost".to_owned()
    } else {
        domain
    };

    format!("{slug}-{short_id}.{domain}")
}

#[allow(clippy::too_many_arguments)]
async fn insert_service(
    project_id: &str,
    name: &str,
    slug: &str,
    repo_url: &str,
    branch: &str,
    dockerfile_path: &str,
    container_port: i32,
    health_path: Option<&str>,
) -> laravel::Result<Service> {
    for _ in 0..HOSTNAME_ATTEMPTS {
        let short_id = str::random(HOSTNAME_SHORT_ID_LENGTH)
            .to_lowercase()
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .collect::<String>();
        let hostname = platform_hostname(slug, &short_id);

        let taken = db::table("service")
            .filter(col("platformHostname").eq(&hostname))
            .exists()
            .await?;
        if taken {
            continue;
        }

        let created = create!(Service {
            id: str::uuid().to_string(),
            project_id: project_id.to_owned(),
            name: name.to_owned(),
            slug: slug.to_owned(),
            repo_url: repo_url.to_owned(),
            branch: branch.to_owned(),
            dockerfile_path: dockerfile_path.to_owned(),
            container_port,
            health_path: health_path.map(str::to_owned),
            platform_hostname: hostname,
            suspended_from_status: None,
            last_auto_deploy_sha: None,
            preview_of_service_id: None,
            preview_expires_at: None,
        });

        match created.await {
            Ok(service) => return Ok(service),
            Err(error) if error.to_string().contains("service_platform_hostname_key") => {
                continue;
            }
            Err(error) => return Err(error),
        }
    }

    Err(laravel::Error::msg(
        "The Platform Subdomain for this Service could not be created.",
    ))
}

#[allow(clippy::too_many_arguments)]
pub async fn create_service(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    name: &str,
    repo_url: &str,
    branch: Option<&str>,
    dockerfile_path: Option<&str>,
    container_port: Option<i32>,
    health_path: Option<&str>,
) -> laravel::Result<ServiceSummary> {
    let name = validate_name(name)?;
    let slug = slugify(&name);
    if slug.is_empty() {
        return Err(invalid(
            "The Service name must contain a letter or digit to form a slug.",
        ));
    }
    let slug = slug
        .trim_end_matches('-')
        .chars()
        .take(MAX_SLUG_LENGTH)
        .collect::<String>();

    let repo_url = validate_repo_url(repo_url)?;
    let branch = validate_branch(branch)?;
    let dockerfile_path = validate_dockerfile_path(dockerfile_path)?;
    let container_port = validate_container_port(container_port)?;
    let health_path = validate_health_path(health_path)?;

    require_project(organization_id, project_id).await?;

    let service = db::transaction(async |_| {
        db::query!("SELECT pg_advisory_xact_lock(hashtext({organization_id}))")
            .statement()
            .await?;

        quota::assert_service_slot(organization_id, project_id).await?;

        insert_service(
            project_id,
            &name,
            &slug,
            &repo_url,
            &branch,
            &dockerfile_path,
            container_port,
            health_path.as_deref(),
        )
        .await
    })
    .await?;

    audit::record(
        "service.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": service.project_id,
            "serviceId": service.id,
            "name": service.name,
            "slug": service.slug,
            "platformHostname": service.platform_hostname,
        }),
    )
    .await?;

    summarize(service).await
}

pub async fn set_auto_deploy(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    auto_deploy: bool,
) -> laravel::Result<ServiceSummary> {
    let current = get(organization_id, service_id).await?;

    let mut service = Service::query()
        .filter(Service::id.eq(service_id))
        .first()
        .await?
        .or_abort(404)?;

    laravel::model::update!(service { auto_deploy }).await?;

    audit::record(
        "service.updated",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "serviceId": current.id, "autoDeploy": auto_deploy }),
    )
    .await?;

    summarize(service).await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_config(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    repo_url: &str,
    branch: Option<&str>,
    dockerfile_path: Option<&str>,
    container_port: Option<i32>,
    health_path: Option<&str>,
) -> laravel::Result<ServiceSummary> {
    let repo_url = validate_repo_url(repo_url)?;
    let branch = validate_branch(branch)?;
    let dockerfile_path = validate_dockerfile_path(dockerfile_path)?;
    let container_port = validate_container_port(container_port)?;
    let health_path = validate_health_path(health_path)?;

    let current = get(organization_id, service_id).await?;
    let mut service = Service::query()
        .filter(Service::id.eq(service_id))
        .first()
        .await?
        .or_abort(404)?;

    let source_changed = service.repo_url != repo_url || service.branch != branch;
    let last_auto_deploy_sha = if source_changed {
        None
    } else {
        service.last_auto_deploy_sha.clone()
    };

    laravel::model::update!(service {
        repo_url: repo_url.clone(),
        branch: branch.clone(),
        dockerfile_path: dockerfile_path.clone(),
        container_port,
        health_path: health_path.clone(),
        last_auto_deploy_sha,
    })
    .await?;

    audit::record(
        "service.updated",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "serviceId": current.id,
            "repoUrl": repo_url,
            "branch": branch,
            "dockerfilePath": dockerfile_path,
            "containerPort": container_port,
            "healthPath": health_path,
        }),
    )
    .await?;

    summarize(service).await
}

#[derive(Clone, Copy)]
enum PowerAction {
    Start,
    Stop,
    Restart,
}

impl PowerAction {
    fn audit_action(self) -> &'static str {
        match self {
            Self::Start => "service.started",
            Self::Stop => "service.stopped",
            Self::Restart => "service.restarted",
        }
    }
}

/// Applies a power transition through the Node Agent and keeps the cached
/// `service.status` in step with it. The Agent owns the container, so it is the
/// authority; the row is updated only after the Agent accepts.
async fn apply_power_action(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    action: PowerAction,
) -> laravel::Result<ServiceSummary> {
    let current = get(organization_id, service_id).await?;

    if current.status == "suspended" {
        return Err(laravel::abort_with(
            laravel::http::StatusCode::CONFLICT,
            "The Service is suspended. Contact a platform admin.",
        ));
    }

    let node = nodes::require_healthy().await?;

    let reply = match action {
        PowerAction::Start => node_agent::start_service(&node, service_id).await,
        PowerAction::Stop => node_agent::stop_service(&node, service_id).await,
        PowerAction::Restart => node_agent::restart_service(&node, service_id).await,
    };

    match reply {
        node_agent::Reply::Accepted(_) => {}
        node_agent::Reply::Refused(404) => {
            return Err(laravel::abort_with(
                laravel::http::StatusCode::CONFLICT,
                "The Service has no container yet. Run a Deployment first.",
            ));
        }
        node_agent::Reply::Refused(status) => {
            return Err(laravel::abort_with(
                laravel::http::StatusCode::BAD_GATEWAY,
                format!("Node Agent menolak aksi Service ({status})."),
            ));
        }
        node_agent::Reply::Unreachable => {
            return Err(laravel::abort_with(
                laravel::http::StatusCode::BAD_GATEWAY,
                "The Node Agent cannot be reached.",
            ));
        }
    }

    let status = match action {
        PowerAction::Start | PowerAction::Restart => "running",
        PowerAction::Stop => "stopped",
    };

    db::query!(r#"UPDATE "service" SET "status" = {status}, "updatedAt" = now() WHERE "id" = {service_id}"#)
        .update()
        .await?;

    audit::record(
        action.audit_action(),
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": current.project_id,
            "serviceId": current.id,
            "name": current.name,
        }),
    )
    .await?;

    get(organization_id, service_id).await
}

pub async fn start_service(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
) -> laravel::Result<ServiceSummary> {
    apply_power_action(organization_id, service_id, actor_user_id, PowerAction::Start).await
}

pub async fn stop_service(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
) -> laravel::Result<ServiceSummary> {
    apply_power_action(organization_id, service_id, actor_user_id, PowerAction::Stop).await
}

pub async fn restart_service(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
) -> laravel::Result<ServiceSummary> {
    apply_power_action(organization_id, service_id, actor_user_id, PowerAction::Restart).await
}

pub async fn delete_service(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    confirmation: &str,
) -> laravel::Result<ServiceSummary> {
    let current = get(organization_id, service_id).await?;

    if confirmation.trim().is_empty() {
        return Err(invalid("Confirmation of the Service name is required."));
    }
    if confirmation.trim() != current.name {
        return Err(invalid("The confirmation text does not match the Service name."));
    }

    // Preview environments are Service rows too, so deleting the parent must take
    // their containers and routes with it before the cascade removes the rows.
    #[derive(laravel::db::FromRow)]
    struct PreviewId {
        id: String,
    }

    let previews = db::query!(r#"SELECT "id" FROM "service" WHERE "previewOfServiceId" = {service_id}"#)
        .select_as::<PreviewId>()
        .await?;

    let building_deployments = db::query!(
        r#"SELECT d."id" FROM "deployment" d
           JOIN "service" s ON s."id" = d."serviceId"
           WHERE (s."id" = {service_id} OR s."previewOfServiceId" = {service_id})
             AND d."status" = 'building'"#
    )
    .select_as::<PreviewId>()
    .await?;

    db::table("service").filter(col("id").eq(service_id)).delete().await?;

    // Best effort: the Service row is already gone, so a node that is unreachable
    // must not fail the delete the user asked for.
    if let Some(node) = nodes::healthy().await? {
        for build in building_deployments {
            let _ = node_agent::cancel_build(&node, &build.id).await;
        }
        for preview in previews {
            let _ = node_agent::remove_service(&node, &preview.id).await;
        }
        let _ = node_agent::remove_service(&node, service_id).await;
    }

    audit::record(
        "service.deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": current.project_id,
            "serviceId": current.id,
            "name": current.name,
            "slug": current.slug,
        }),
    )
    .await?;

    Ok(current)
}

/// Every Service in an Organization, across its Projects. The Domains page
/// needs this to offer a Service selector without asking per Project.
pub async fn list_all(organization_id: &str) -> laravel::Result<Vec<ServiceSummary>> {
    let services = db::query!(
        r#"SELECT s.* FROM "service" s
           JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id}
             AND s."previewOfServiceId" IS NULL
           ORDER BY p."createdAt", s."createdAt", s."id""#
    )
    .select_as::<Service>()
    .await?;

    let mut summaries = Vec::with_capacity(services.len());
    for service in services {
        summaries.push(ServiceSummary::from(service));
    }

    Ok(summaries)
}

/// A Service plus its Project name, for the organization-wide Service list.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceListItem {
    #[serde(flatten)]
    pub service: ServiceSummary,
    pub project_name: String,
}

pub async fn list_all_detailed(organization_id: &str) -> laravel::Result<Vec<ServiceListItem>> {
    #[derive(laravel::db::FromRow)]
    struct ProjectName {
        id: String,
        name: String,
    }

    let names = db::query!(r#"SELECT "id", "name" FROM "project" WHERE "organizationId" = {organization_id}"#)
        .select_as::<ProjectName>()
        .await?
        .into_iter()
        .map(|project| (project.id, project.name))
        .collect::<std::collections::HashMap<_, _>>();

    Ok(list_all(organization_id)
        .await?
        .into_iter()
        .map(|service| ServiceListItem {
            project_name: names
                .get(&service.project_id)
                .cloned()
                .unwrap_or_else(|| "Project".to_owned()),
            service,
        })
        .collect())
}
