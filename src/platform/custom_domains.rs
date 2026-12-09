use hickory_resolver::TokioResolver;
use laravel::db;
use laravel::errors::Status;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::config::platform::Platform;
use crate::models::CustomDomain;
use crate::platform::audit;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::services;

const MAX_HOSTNAME_LENGTH: usize = 253;
const MAX_CERTIFICATE_LABEL: &str = "pma";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsInstruction {
    pub name: String,
    pub value: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainInstructions {
    pub txt: DnsInstruction,
    pub a: DnsInstruction,
    pub cname: DnsInstruction,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomDomainSummary {
    pub id: String,
    pub service_id: String,
    pub service_name: String,
    pub project_id: String,
    pub project_name: String,
    pub hostname: String,
    pub status: String,
    pub certificate_status: String,
    pub verified_at: Option<laravel::time::Timestamp>,
    pub last_error: Option<String>,
    pub instructions: DomainInstructions,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidDomain(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(409)]
pub struct DomainConflict(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("Deploy the Service before verifying the Custom Domain.")]
#[status(409)]
pub struct ServiceNotRunning;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not route the hostname. Try again when the node is healthy.")]
#[status(502)]
pub struct RoutingFailed;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not remove the hostname route. Try again when the node is healthy.")]
#[status(502)]
pub struct RemovalFailed;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidDomain(message.into()))
}

fn platform_domain() -> String {
    let domain = laravel::config()
        .section::<Platform>()
        .platform_domain
        .trim()
        .trim_matches('.')
        .to_owned();
    if domain.is_empty() {
        "localhost".to_owned()
    } else {
        domain
    }
}

fn platform_ip() -> Option<String> {
    std::env::var("PLATFORM_IP")
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

/// Accepts only a bare DNS hostname: no scheme, port, path, wildcard, or IP.
pub fn normalize_hostname(value: &str) -> laravel::Result<String> {
    let hostname = value.trim().to_lowercase().trim_end_matches('.').to_owned();
    if hostname.is_empty() {
        return Err(invalid("Hostname is required."));
    }
    if hostname.len() > MAX_HOSTNAME_LENGTH
        || hostname.contains("://")
        || hostname
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '/' | ':' | '@' | '*' | '?' | '#'))
        || hostname.parse::<std::net::IpAddr>().is_ok()
    {
        return Err(invalid(
            "Enter a bare hostname such as app.example.com, without a scheme or port.",
        ));
    }

    let labels = hostname.split('.').collect::<Vec<_>>();
    if labels.len() < 2
        || !labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
    {
        return Err(invalid("The hostname is not a valid domain name."));
    }

    Ok(hostname)
}

fn instructions(hostname: &str, verification_token: &str) -> DomainInstructions {
    DomainInstructions {
        txt: DnsInstruction {
            name: format!("_stealth-verify.{hostname}"),
            value: Some(verification_token.to_owned()),
        },
        a: DnsInstruction {
            name: hostname.to_owned(),
            value: platform_ip(),
        },
        cname: DnsInstruction {
            name: hostname.to_owned(),
            value: Some(platform_domain()),
        },
    }
}

#[derive(laravel::db::FromRow)]
struct DomainRow {
    id: String,
    #[db(rename = "serviceId")]
    service_id: String,
    hostname: String,
    status: String,
    #[db(rename = "verificationToken")]
    verification_token: String,
    #[db(rename = "certificateStatus")]
    certificate_status: String,
    #[db(rename = "verifiedAt")]
    verified_at: Option<laravel::time::Timestamp>,
    #[db(rename = "lastError")]
    last_error: Option<String>,
    #[db(rename = "createdAt")]
    created_at: laravel::time::Timestamp,
    #[db(rename = "updatedAt")]
    updated_at: laravel::time::Timestamp,
    #[db(rename = "serviceName")]
    service_name: String,
    #[db(rename = "projectId")]
    project_id: String,
    #[db(rename = "projectName")]
    project_name: String,
}

impl From<DomainRow> for CustomDomainSummary {
    fn from(row: DomainRow) -> Self {
        Self {
            id: row.id,
            service_id: row.service_id,
            service_name: row.service_name,
            project_id: row.project_id,
            project_name: row.project_name,
            hostname: row.hostname.clone(),
            status: row.status,
            certificate_status: row.certificate_status,
            verified_at: row.verified_at,
            last_error: row.last_error,
            instructions: instructions(&row.hostname, &row.verification_token),
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

pub async fn list_organization_custom_domains(organization_id: &str) -> laravel::Result<Vec<CustomDomainSummary>> {
    let rows = db::query!(
        r#"SELECT cd.*, s."name" AS "serviceName", p."id" AS "projectId", p."name" AS "projectName"
           FROM "custom_domain" cd
           JOIN "service" s ON s."id" = cd."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           WHERE p."organizationId" = {organization_id}
           ORDER BY cd."createdAt" DESC"#
    )
    .select_as::<DomainRow>()
    .await?;

    Ok(rows.into_iter().map(Into::into).collect())
}

async fn load_for_service(service_id: &str) -> laravel::Result<Option<CustomDomain>> {
    CustomDomain::query()
        .filter(CustomDomain::service_id.eq(service_id))
        .first()
        .await
}

async fn load_row(service_id: &str) -> laravel::Result<Option<DomainRow>> {
    db::query!(
        r#"SELECT cd.*, s."name" AS "serviceName", p."id" AS "projectId", p."name" AS "projectName"
           FROM "custom_domain" cd
           JOIN "service" s ON s."id" = cd."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           WHERE cd."serviceId" = {service_id}"#
    )
    .select_one_as::<DomainRow>()
    .await
}

async fn hostname_available(hostname: &str, service_id: &str) -> laravel::Result<bool> {
    let taken = db::query!(
        r#"SELECT 1 FROM "custom_domain"
           WHERE lower("hostname") = {hostname} AND "serviceId" <> {service_id}
           UNION ALL
           SELECT 1 FROM "service" WHERE lower("platformHostname") = {hostname}
           LIMIT 1"#
    )
    .scalar::<i32>()
    .await?;

    Ok(taken.is_none())
}

pub async fn add_domain(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    hostname: &str,
) -> laravel::Result<CustomDomainSummary> {
    let service = services::get(organization_id, service_id).await?;
    let hostname = normalize_hostname(hostname)?;

    if load_for_service(service_id).await?.is_some() {
        return Err(DomainConflict(
            "This Service already has a Custom Domain. Delete it before adding another.".into(),
        )
        .into());
    }
    if !hostname_available(&hostname, service_id).await? {
        return Err(DomainConflict("That hostname is already used by another Service.".into()).into());
    }

    let mut token = [0u8; 16];
    getrandom::fill(&mut token).map_err(|_| laravel::Error::msg("Could not create the verification token."))?;
    let verification_token = hex::encode(token);

    let domain = db::query!(
        r#"INSERT INTO "custom_domain" ("id", "serviceId", "hostname", "verificationToken")
           VALUES (gen_random_uuid()::text, {service_id}, {hostname}, {verification_token})
           RETURNING *"#
    )
    .insert_returning_as::<CustomDomain>()
    .await?
    .ok_or_else(|| laravel::Error::msg("The Custom Domain was not saved."))?;

    audit::record(
        "custom_domain.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": service.project_id,
            "serviceId": service_id,
            "domainId": domain.id,
            "hostname": domain.hostname,
        }),
    )
    .await?;

    let _ = domain;
    reload(service_id).await
}

async fn resolver() -> laravel::Result<TokioResolver> {
    // hickory-resolver 0.26 made `build()` fallible: reading the system config
    // now reports its own error instead of panicking or silently defaulting.
    TokioResolver::builder_tokio()
        .map_err(|_| laravel::Error::msg("The DNS resolver is unavailable."))?
        .build()
        .map_err(|_| laravel::Error::msg("The DNS resolver is unavailable."))
}

async fn check_dns(domain: &CustomDomain) -> Option<String> {
    let resolver = match resolver().await {
        Ok(resolver) => resolver,
        Err(_) => return Some("The DNS resolver is unavailable.".to_owned()),
    };

    let txt_name = format!("_stealth-verify.{}", domain.hostname);
    let txt = match resolver.txt_lookup(txt_name.clone()).await {
        Ok(records) => records
            .answers()
            .iter()
            .filter_map(|record| match &record.data {
                hickory_resolver::proto::rr::RData::TXT(txt) => Some(
                    txt.txt_data
                        .iter()
                        .map(|chunk| String::from_utf8_lossy(chunk).into_owned())
                        .collect::<String>(),
                ),
                _ => None,
            })
            .collect::<Vec<_>>(),
        Err(_) => {
            return Some(format!("The TXT record {txt_name} cannot be read."));
        }
    };

    if !txt.iter().any(|value| value == &domain.verification_token) {
        return Some(format!(
            "The TXT record {txt_name} does not contain the verification value."
        ));
    }

    let addresses = match resolver.lookup_ip(domain.hostname.as_str()).await {
        Ok(addresses) => addresses.iter().map(|address| address.to_string()).collect::<Vec<_>>(),
        Err(_) => {
            return Some(format!("Hostname {} does not point at the platform.", domain.hostname));
        }
    };

    if addresses.is_empty() {
        return Some(format!("Hostname {} does not point at the platform.", domain.hostname));
    }

    if let Some(expected) = platform_ip()
        && !addresses.iter().any(|address| address == &expected)
    {
        return Some(format!(
            "Hostname {} does not point at the platform ({}).",
            domain.hostname, expected
        ));
    }

    None
}

async fn persist_verification(
    domain: &CustomDomain,
    status: &str,
    certificate_status: &str,
    last_error: Option<&str>,
    verified_at: Option<laravel::time::Timestamp>,
) -> laravel::Result<()> {
    let id = &domain.id;
    db::query!(
        r#"UPDATE "custom_domain"
           SET "status" = {status}, "certificateStatus" = {certificate_status},
               "lastError" = {last_error}, "verifiedAt" = {verified_at}, "updatedAt" = now()
           WHERE "id" = {id}"#
    )
    .update()
    .await?;

    Ok(())
}

pub async fn verify_domain(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
) -> laravel::Result<CustomDomainSummary> {
    let _service = services::get(organization_id, service_id).await?;
    let domain = load_for_service(service_id).await?.or_abort(404)?;

    if let Some(failure) = check_dns(&domain).await {
        persist_verification(&domain, "failed", "failed", Some(&failure), None).await?;
        audit::record(
            "custom_domain.verification_failed",
            organization_id,
            Some(actor_user_id),
            None,
            serde_json::json!({
                "serviceId": service_id,
                "domainId": domain.id,
                "hostname": domain.hostname,
                "status": "failed",
                "error": failure,
            }),
        )
        .await?;

        return reload(service_id).await;
    }

    let routed = match nodes::healthy().await? {
        Some(node) => node_agent::route_hostname(&node, service_id, &domain.hostname).await,
        None => node_agent::Reply::Unreachable,
    };

    match routed {
        node_agent::Reply::Accepted(state) if state.routed => {}
        node_agent::Reply::Refused(404) => return Err(ServiceNotRunning.into()),
        node_agent::Reply::Refused(409) => return Err(ServiceNotRunning.into()),
        node_agent::Reply::Accepted(_) | node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            let failure = "The Node Agent could not route the hostname. Try again when the node is healthy.";
            persist_verification(&domain, "failed", "failed", Some(failure), None).await?;
            audit::record(
                "custom_domain.verification_failed",
                organization_id,
                Some(actor_user_id),
                None,
                serde_json::json!({
                    "serviceId": service_id,
                    "domainId": domain.id,
                    "hostname": domain.hostname,
                    "status": "failed",
                    "error": failure,
                }),
            )
            .await?;

            return reload(service_id).await;
        }
    }

    persist_verification(&domain, "active", "issued", None, Some(laravel::time::Timestamp::now())).await?;
    audit::record(
        "custom_domain.verified",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "serviceId": service_id,
            "domainId": domain.id,
            "hostname": domain.hostname,
            "status": "active",
        }),
    )
    .await?;

    reload(service_id).await
}

async fn reload(service_id: &str) -> laravel::Result<CustomDomainSummary> {
    load_row(service_id)
        .await?
        .map(Into::into)
        .ok_or_else(|| laravel::Error::msg("Custom Domain not found."))
}

pub async fn delete_domain(organization_id: &str, service_id: &str, actor_user_id: &str) -> laravel::Result<()> {
    let _service = services::get(organization_id, service_id).await?;
    let domain = load_for_service(service_id).await?.or_abort(404)?;

    let removed = match nodes::healthy().await? {
        Some(node) => node_agent::remove_hostname(&node, service_id, &domain.hostname).await,
        None => node_agent::Reply::Unreachable,
    };

    match removed {
        node_agent::Reply::Accepted(_) | node_agent::Reply::Refused(404) => {}
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            return Err(RemovalFailed.into());
        }
    }

    let id = &domain.id;
    db::query!(r#"DELETE FROM "custom_domain" WHERE "id" = {id}"#)
        .delete()
        .await?;

    audit::record(
        "custom_domain.deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "serviceId": service_id,
            "domainId": domain.id,
            "hostname": domain.hostname,
        }),
    )
    .await?;

    Ok(())
}

/// Only Platform Subdomains and active Custom Domains may receive a
/// certificate, so the platform cannot mint arbitrary names.
pub async fn is_certificate_hostname_allowed(hostname: &str) -> laravel::Result<bool> {
    let normalized = hostname.trim().to_lowercase().trim_end_matches('.').to_owned();
    if normalized.is_empty() {
        return Ok(false);
    }

    let tunnel_origin = std::env::var("TUNNEL_ORIGIN_HOSTNAME")
        .ok()
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "caddy".to_owned());
    if normalized == tunnel_origin {
        return Ok(true);
    }
    if normalized == format!("s3.{}", platform_domain().to_lowercase()) {
        return Ok(true);
    }

    let pma = format!("{MAX_CERTIFICATE_LABEL}.{}", platform_domain().to_lowercase());
    if normalized == pma {
        return Ok(true);
    }

    let found = db::query!(
        r#"SELECT 1 FROM "service" WHERE lower("platformHostname") = {normalized}
           UNION ALL
           SELECT 1 FROM "custom_domain" WHERE lower("hostname") = {normalized} AND "status" = 'active'
           LIMIT 1"#
    )
    .scalar::<i32>()
    .await?;

    Ok(found.is_some())
}
