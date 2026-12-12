use laravel::db::{self, col};
use laravel::errors::Status;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::models::DatabaseInstance;
use crate::platform::audit;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::projects;
use crate::platform::quota::{self, Quotas};
use crate::platform::revisions;
use crate::platform::secrets;

/// The container network alias a Service uses; never a host port, so it only
/// resolves inside the Project network.
const DATABASE_HOSTNAME: &str = "db";
const MAX_HOSTNAME_SUFFIX: usize = 6;
const HOSTNAME_ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhpMyAdmin {
    pub enabled: bool,
    pub hostname: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseSummary {
    pub id: String,
    pub project_id: String,
    pub project_name: String,
    pub engine: String,
    pub version: String,
    pub database_name: String,
    pub username: String,
    pub storage_limit_mb: i32,
    pub status: String,
    pub healthy: bool,
    pub usage_mb: Option<i64>,
    pub over_quota: bool,
    pub connection_string: Option<String>,
    pub php_my_admin: PhpMyAdmin,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDatabase {
    pub database: Option<DatabaseSummary>,
    pub needs_redeploy: bool,
}

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidDatabase(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not start the Database. Try again when the node is healthy.")]
#[status(502)]
pub struct ProvisioningFailed;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not remove the Database. Try again when the node is healthy.")]
#[status(502)]
pub struct RemovalFailed;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Node Agent could not rotate the credentials. Try again when the node is healthy.")]
#[status(502)]
pub struct RotationFailed;

#[derive(Debug, thiserror::Error, Status)]
#[error("The Database is not running. Start it before rotating credentials.")]
#[status(409)]
pub struct NotRunning;

#[derive(Debug, thiserror::Error, Status)]
#[error("Could not allocate a unique Database username. Try again.")]
#[status(503)]
pub struct UsernameConflict;

#[derive(Debug, thiserror::Error, Status)]
#[error("phpMyAdmin is only available for MySQL Databases.")]
#[status(409)]
pub struct PhpMyAdminUnsupported;

#[derive(Clone, Copy)]
struct Measurement {
    status: &'static str,
    healthy: bool,
    usage_mb: Option<i64>,
    over_quota: bool,
}

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidDatabase(message.into()))
}

fn normalize_engine(value: Option<&str>) -> laravel::Result<&'static str> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok("postgres"),
        Some("postgres") => Ok("postgres"),
        Some("mysql") => Ok("mysql"),
        Some(_) => Err(invalid("The Database engine must be \"postgres\" or \"mysql\".")),
    }
}

fn normalize_storage(value: Option<i32>) -> laravel::Result<i32> {
    let value = value.unwrap_or(Quotas::DATABASE_STORAGE_MB);
    if !(1..=Quotas::DATABASE_STORAGE_MB).contains(&value) {
        return Err(invalid(format!(
            "The Database storage limit must be between 1 and {} MB.",
            Quotas::DATABASE_STORAGE_MB
        )));
    }
    Ok(value)
}

fn random_password() -> laravel::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| laravel::Error::msg("Could not create the Database password."))?;
    Ok(hex::encode(bytes))
}

fn object_names(id: &str) -> (String, String) {
    let key: String = id.chars().filter(char::is_ascii_alphanumeric).take(24).collect();
    let key = if key.is_empty() { "tenant".to_owned() } else { key };
    (format!("db_{key}"), format!("u_{key}"))
}

fn role_prefix(project_name: &str) -> String {
    let ascii: String = project_name
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c
            } else if c.is_whitespace() || c == '-' || c == '_' || c == '.' {
                '_'
            } else {
                '\0'
            }
        })
        .filter(|c| *c != '\0')
        .collect();
    let prefix = ascii
        .split('_')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("_")
        .chars()
        .take(20)
        .collect::<String>()
        .trim_end_matches('_')
        .to_owned();

    if prefix.is_empty() { "db".to_owned() } else { prefix }
}

fn role_suffix() -> laravel::Result<String> {
    let mut bytes = [0u8; MAX_HOSTNAME_SUFFIX];
    getrandom::fill(&mut bytes).map_err(|_| laravel::Error::msg("Could not create the Database username."))?;
    Ok(bytes
        .into_iter()
        .map(|byte| HOSTNAME_ALPHABET[byte as usize % HOSTNAME_ALPHABET.len()] as char)
        .collect())
}

async fn unique_role(project_name: &str) -> laravel::Result<String> {
    for _ in 0..8 {
        let candidate = format!("{}_{}", role_prefix(project_name), role_suffix()?);
        let taken = db::table("database")
            .filter(col("username").eq(&candidate))
            .exists()
            .await?;
        if !taken {
            return Ok(candidate);
        }
    }

    Err(UsernameConflict.into())
}

fn php_my_admin_hostname(engine: &str) -> Option<String> {
    if engine != "mysql" {
        return None;
    }

    let domain = laravel::config()
        .section::<crate::config::platform::Platform>()
        .platform_domain
        .trim()
        .trim_matches('.')
        .to_owned();
    let domain = if domain.is_empty() {
        "localhost".to_owned()
    } else {
        domain
    };

    Some(format!("pma.{domain}"))
}

fn connection_string(database: &DatabaseInstance, password: &str) -> String {
    let (scheme, port) = if database.engine == "mysql" {
        ("mysql", 3306)
    } else {
        ("postgres", 5432)
    };
    let username = url::form_urlencoded::byte_serialize(database.username.as_bytes()).collect::<String>();
    let password = url::form_urlencoded::byte_serialize(password.as_bytes()).collect::<String>();
    let name = url::form_urlencoded::byte_serialize(database.database_name.as_bytes()).collect::<String>();
    let base = format!("{scheme}://{username}:{password}@{DATABASE_HOSTNAME}:{port}/{name}");

    if database.engine == "mysql" {
        format!("{base}?ssl-mode=REQUIRED")
    } else {
        base
    }
}

fn map_agent_status(status: &str) -> &'static str {
    match status {
        "running" => "running",
        "stopped" => "stopped",
        _ => "failed",
    }
}

async fn measure(database: &DatabaseInstance) -> laravel::Result<Measurement> {
    let Some(node) = nodes::healthy().await? else {
        return Ok(fallback_measurement(&database.status));
    };

    match node_agent::read_database(&node, &database.id, database.storage_limit_mb).await {
        node_agent::Reply::Accepted(state) => Ok(Measurement {
            status: map_agent_status(&state.status),
            healthy: state.healthy,
            usage_mb: Some(state.usage_mb),
            over_quota: state.over_quota,
        }),
        node_agent::Reply::Refused(404) => Ok(Measurement {
            status: "failed",
            healthy: false,
            usage_mb: Some(0),
            over_quota: false,
        }),
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => Ok(fallback_measurement(&database.status)),
    }
}

fn fallback_measurement(status: &str) -> Measurement {
    Measurement {
        status: if status == "provisioning" {
            "provisioning"
        } else {
            "stopped"
        },
        healthy: false,
        usage_mb: None,
        over_quota: false,
    }
}

async fn persist_status(database: &mut DatabaseInstance, status: &str) -> laravel::Result<()> {
    if database.status == status || status == "provisioning" {
        return Ok(());
    }

    let id = &database.id;
    db::query!(r#"UPDATE "database" SET "status" = {status} WHERE "id" = {id}"#)
        .update()
        .await?;
    database.status = status.to_owned();

    Ok(())
}

async fn summarize(
    mut database: DatabaseInstance,
    project_name: &str,
    include_connection_string: bool,
) -> laravel::Result<DatabaseSummary> {
    let measurement = measure(&database).await?;
    persist_status(&mut database, measurement.status).await?;

    let connection_string = if include_connection_string {
        Some(connection_string(
            &database,
            &secrets::decrypt(&database.encrypted_password)?,
        ))
    } else {
        None
    };

    let hostname = database
        .php_my_admin_hostname
        .clone()
        .or_else(|| php_my_admin_hostname(&database.engine));
    let enabled = hostname.is_some();

    Ok(DatabaseSummary {
        id: database.id.clone(),
        project_id: database.project_id.clone(),
        project_name: project_name.to_owned(),
        engine: database.engine,
        version: database.version,
        database_name: database.database_name,
        username: database.username,
        storage_limit_mb: database.storage_limit_mb,
        status: measurement.status.to_owned(),
        healthy: measurement.healthy,
        usage_mb: measurement.usage_mb,
        over_quota: measurement.over_quota,
        connection_string,
        php_my_admin: PhpMyAdmin { enabled, hostname },
        created_at: database.created_at,
        updated_at: database.updated_at,
    })
}

pub async fn get_project_database(
    organization_id: &str,
    project_id: &str,
    include_connection_string: bool,
) -> laravel::Result<ProjectDatabase> {
    let project = projects::get(organization_id, project_id).await?;
    let database = db::query!(r#"SELECT * FROM "database" WHERE "projectId" = {project_id}"#)
        .select_one_as::<DatabaseInstance>()
        .await?;
    let needs_redeploy = revisions::project_needs_redeploy(project_id).await?;

    let database = match database {
        Some(database) => Some(summarize(database, &project.name, include_connection_string).await?),
        None => None,
    };

    Ok(ProjectDatabase {
        database,
        needs_redeploy,
    })
}

pub async fn list_organization_databases(
    organization_id: &str,
    include_connection_string: bool,
) -> laravel::Result<Vec<DatabaseSummary>> {
    #[derive(laravel::db::FromRow)]
    struct ProjectName {
        id: String,
        name: String,
    }

    let databases = db::query!(
        r#"SELECT d.* FROM "database" d JOIN "project" p ON p."id" = d."projectId"
           WHERE p."organizationId" = {organization_id}
           ORDER BY p."createdAt", d."createdAt", d."id""#
    )
    .select_as::<DatabaseInstance>()
    .await?;

    let names = db::query!(r#"SELECT "id", "name" FROM "project" WHERE "organizationId" = {organization_id}"#)
        .select_as::<ProjectName>()
        .await?
        .into_iter()
        .map(|project| (project.id, project.name))
        .collect::<std::collections::HashMap<_, _>>();

    let mut summaries = Vec::with_capacity(databases.len());
    for database in databases {
        let project_name = names
            .get(&database.project_id)
            .cloned()
            .unwrap_or_else(|| "Project".to_owned());
        summaries.push(summarize(database, &project_name, include_connection_string).await?);
    }

    Ok(summaries)
}

pub async fn create_project_database(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    engine: Option<&str>,
    storage_limit_mb: Option<i32>,
) -> laravel::Result<DatabaseSummary> {
    let engine = normalize_engine(engine)?;
    let storage_limit_mb = normalize_storage(storage_limit_mb)?;
    let version = if engine == "mysql" { "8" } else { "16" };
    let project = projects::get(organization_id, project_id).await?;

    let password = random_password()?;
    let encrypted_password = secrets::encrypt(&password)?;
    let id = str::uuid().to_string();
    let (database_name, _legacy_role) = object_names(&id);
    let php_my_admin_hostname = php_my_admin_hostname(engine);

    let database = db::transaction(async |_| {
        // Serialize role allocation and the quota count with the insert.
        db::query!(r#"SELECT pg_advisory_xact_lock(hashtext('database_username_alloc'))"#)
            .statement()
            .await?;

        quota::assert_database_slot(project_id).await?;

        let role = unique_role(&project.name).await?;
        let database = db::query!(
            r#"INSERT INTO "database"
                 ("id", "projectId", "engine", "version", "databaseName", "username",
                  "encryptedPassword", "storageLimitMb", "status", "phpMyAdminHostname")
               VALUES ({id}, {project_id}, {engine}, {version}, {database_name}, {role},
                       {encrypted_password}, {storage_limit_mb}, 'provisioning', {php_my_admin_hostname})
               RETURNING *"#
        )
        .insert_returning_as::<DatabaseInstance>()
        .await?
        .ok_or_else(|| laravel::Error::msg("The Database was not saved."))?;

        Ok(database)
    })
    .await?;

    let provisioned = match nodes::healthy().await? {
        Some(node) => {
            let request = node_agent::DatabaseRequest {
                database_id: database.id.clone(),
                project_id: project_id.to_owned(),
                organization_id: organization_id.to_owned(),
                engine: engine.to_owned(),
                php_my_admin_hostname: php_my_admin_hostname.clone(),
                database_name: database_name.clone(),
                username: database.username.clone(),
                password: password.clone(),
                storage_limit_mb,
            };
            node_agent::ensure_database(&node, &request).await
        }
        None => node_agent::Reply::Unreachable,
    };

    match provisioned {
        node_agent::Reply::Accepted(state) => {
            let status = map_agent_status(&state.status);
            let id = &database.id;
            db::query!(r#"UPDATE "database" SET "status" = {status} WHERE "id" = {id}"#)
                .update()
                .await?;
        }
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            // A row the user cannot use must not hold the Project's quota.
            let id = &database.id;
            let _ = db::query!(r#"DELETE FROM "database" WHERE "id" = {id}"#).delete().await;
            return Err(ProvisioningFailed.into());
        }
    }

    revisions::bump_project_revisions(project_id).await?;

    audit::record(
        "database.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": project_id,
            "databaseId": database.id,
            "engine": engine,
            "version": version,
            "storageLimitMb": storage_limit_mb,
        }),
    )
    .await?;

    get_project_database(organization_id, project_id, true)
        .await?
        .database
        .ok_or_else(|| laravel::Error::msg("The Database was not found after creation."))
}

async fn load_for_project(project_id: &str) -> laravel::Result<Option<DatabaseInstance>> {
    db::query!(r#"SELECT * FROM "database" WHERE "projectId" = {project_id}"#)
        .select_one_as::<DatabaseInstance>()
        .await
}

/// The one phpMyAdmin address for this Platform. It lives on the Platform
/// Domain, so the wildcard certificate and tunnel already cover it.
pub fn shared_php_my_admin_hostname() -> String {
    php_my_admin_hostname("mysql").expect("phpMyAdmin is served for MySQL Databases")
}

#[derive(Clone, Debug)]
pub struct PhpMyAdminCredentials {
    pub database_id: String,
    pub hostname: String,
    pub username: String,
    pub password: String,
}

/// The credentials the SSO bridge signs in with. The password is decrypted here
/// and never leaves the process.
fn php_my_admin_credentials(database: DatabaseInstance) -> laravel::Result<PhpMyAdminCredentials> {
    if database.engine != "mysql" {
        return Err(PhpMyAdminUnsupported.into());
    }

    Ok(PhpMyAdminCredentials {
        database_id: database.id.clone(),
        hostname: database
            .php_my_admin_hostname
            .unwrap_or_else(shared_php_my_admin_hostname),
        username: database.username,
        password: secrets::decrypt(&database.encrypted_password)?,
    })
}

pub async fn php_my_admin_credentials_for_project(
    organization_id: &str,
    project_id: &str,
) -> laravel::Result<PhpMyAdminCredentials> {
    projects::get(organization_id, project_id).await?;
    let database = load_for_project(project_id).await?.or_abort(404)?;

    php_my_admin_credentials(database)
}

pub async fn php_my_admin_credentials_for_database(
    database_id: &str,
) -> laravel::Result<Option<PhpMyAdminCredentials>> {
    let database = db::query!(r#"SELECT * FROM "database" WHERE "id" = {database_id}"#)
        .select_one_as::<DatabaseInstance>()
        .await?;

    database.map(php_my_admin_credentials).transpose()
}

pub async fn delete_project_database(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    confirmation: &str,
) -> laravel::Result<()> {
    let project = projects::get(organization_id, project_id).await?;
    if confirmation.trim().is_empty() {
        return Err(invalid("Confirmation of the Project name is required."));
    }
    if confirmation.trim() != project.name {
        return Err(invalid("The confirmation does not match the Project name."));
    }

    let database = load_for_project(project_id).await?.or_abort(404)?;
    let database_id = &database.id;

    let removed = match nodes::healthy().await? {
        Some(node) => node_agent::remove_database(&node, database_id).await,
        None => node_agent::Reply::Unreachable,
    };

    match removed {
        node_agent::Reply::Accepted(_) | node_agent::Reply::Refused(404) => {}
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            return Err(RemovalFailed.into());
        }
    }

    let id = &database.id;
    db::query!(r#"DELETE FROM "database" WHERE "id" = {id} AND "projectId" = {project_id}"#)
        .delete()
        .await?;
    revisions::bump_project_revisions(project_id).await?;

    audit::record(
        "database.deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "projectId": project_id,
            "databaseId": database.id,
            "engine": database.engine,
            "version": database.version,
        }),
    )
    .await?;

    Ok(())
}

pub async fn rotate_credentials(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
) -> laravel::Result<DatabaseSummary> {
    let project = projects::get(organization_id, project_id).await?;
    let mut database = load_for_project(project_id).await?.or_abort(404)?;
    let password = random_password()?;

    let rotated = match nodes::healthy().await? {
        Some(node) => {
            let request = node_agent::DatabasePasswordRequest {
                engine: database.engine.clone(),
                password: password.clone(),
            };
            node_agent::rotate_database_password(&node, &database.id, &request).await
        }
        None => node_agent::Reply::Unreachable,
    };

    match rotated {
        node_agent::Reply::Accepted(_) => {}
        node_agent::Reply::Refused(404) => return Err(NotRunning.into()),
        node_agent::Reply::Refused(_) | node_agent::Reply::Unreachable => {
            return Err(RotationFailed.into());
        }
    }

    let encrypted_password = secrets::encrypt(&password)?;
    let id = &database.id;
    db::query!(r#"UPDATE "database" SET "encryptedPassword" = {encrypted_password} WHERE "id" = {id}"#)
        .update()
        .await?;
    database.encrypted_password = encrypted_password;
    revisions::bump_project_revisions(project_id).await?;

    audit::record(
        "database.credentials_rotated",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project_id, "databaseId": database.id }),
    )
    .await?;

    summarize(database, &project.name, true).await
}

pub async fn reveal_password(organization_id: &str, project_id: &str, actor_user_id: &str) -> laravel::Result<String> {
    projects::get(organization_id, project_id).await?;
    let database = load_for_project(project_id).await?.or_abort(404)?;

    audit::record(
        "database.password_revealed",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project_id }),
    )
    .await?;

    secrets::decrypt(&database.encrypted_password)
}

/// The `DATABASE_URL` a Deployment must receive for this Project. It is built
/// from the stored password at deploy time, so a running container only sees the
/// value that was current when it started.
pub async fn deployment_database_url(project_id: &str) -> laravel::Result<Option<String>> {
    let Some(database) = load_for_project(project_id).await? else {
        return Ok(None);
    };
    let password = secrets::decrypt(&database.encrypted_password)?;

    Ok(Some(connection_string(&database, &password)))
}
