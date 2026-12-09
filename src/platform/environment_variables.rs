use laravel::db::{self, col};
use laravel::model::create;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::models::EnvironmentVariable;
use crate::platform::audit;
use crate::platform::revisions::bump_revision;
use crate::platform::secrets::{self, MASKED_VALUE};
use crate::platform::services;

const MAX_KEY_LENGTH: usize = 128;
const MAX_VALUE_LENGTH: usize = 8192;
const RESERVED_KEYS: [&str; 1] = ["DATABASE_URL"];
const RESERVED_PREFIX: &str = "STEALTH_";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentVariableSummary {
    pub id: String,
    pub service_id: String,
    pub key: String,
    pub masked_value: String,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

impl From<EnvironmentVariable> for EnvironmentVariableSummary {
    fn from(variable: EnvironmentVariable) -> Self {
        Self {
            id: variable.id,
            service_id: variable.service_id,
            key: variable.key,
            masked_value: MASKED_VALUE.to_owned(),
            created_at: variable.created_at,
            updated_at: variable.updated_at,
        }
    }
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidVariable(pub String);

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("An Environment Variable with this key already exists.")]
#[status(409)]
pub struct DuplicateKey;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidVariable(message.into()))
}

pub fn normalize_key(value: &str) -> laravel::Result<String> {
    let key = value.trim();
    if key.is_empty() {
        return Err(invalid("The Environment Variable key is required."));
    }

    let valid = key.len() <= MAX_KEY_LENGTH
        && key.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');

    if !valid {
        return Err(invalid(
            "The key may contain only letters, digits, and underscores, and must start with a letter or underscore.",
        ));
    }

    let upper = key.to_uppercase();
    if RESERVED_KEYS.contains(&upper.as_str()) {
        return Err(invalid(format!(
            "{upper} is provided by the platform and cannot be set as an Environment Variable."
        )));
    }
    if upper.starts_with(RESERVED_PREFIX) {
        return Err(invalid("Keys starting with STEALTH_ are reserved by the platform."));
    }

    Ok(key.to_owned())
}

pub fn normalize_value(value: &str) -> laravel::Result<String> {
    if value.len() > MAX_VALUE_LENGTH {
        return Err(invalid(format!(
            "The Environment Variable value must be at most {MAX_VALUE_LENGTH} characters."
        )));
    }
    if value.contains('\0') {
        return Err(invalid("The value must not contain NUL characters."));
    }

    Ok(value.to_owned())
}

pub async fn list(organization_id: &str, service_id: &str) -> laravel::Result<(Vec<EnvironmentVariableSummary>, bool)> {
    services::get(organization_id, service_id).await?;

    let variables = EnvironmentVariable::query()
        .filter(EnvironmentVariable::service_id.eq(service_id))
        .order_by(EnvironmentVariable::key)
        .get()
        .await?;

    let needs_redeploy = services::needs_redeploy(service_id).await?;

    Ok((variables.into_iter().map(Into::into).collect(), needs_redeploy))
}

pub async fn create_variable(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    key: &str,
    value: &str,
) -> laravel::Result<EnvironmentVariableSummary> {
    let key = normalize_key(key)?;
    let value = normalize_value(value)?;
    services::get(organization_id, service_id).await?;

    let duplicate = db::table("environment_variable")
        .filter(col("serviceId").eq(service_id) & col("key").eq(&key))
        .exists()
        .await?;
    if duplicate {
        return Err(DuplicateKey.into());
    }

    let variable = create!(EnvironmentVariable {
        id: str::uuid().to_string(),
        service_id: service_id.to_owned(),
        key: key.clone(),
        value_ciphertext: secrets::encrypt(&value)?,
        created_by: Some(actor_user_id.to_owned()),
    })
    .await?;

    bump_revision(service_id).await?;

    audit::record(
        "environment_variable.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "serviceId": service_id, "key": key }),
    )
    .await?;

    Ok(variable.into())
}

pub async fn update_variable(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    variable_id: &str,
    key: Option<&str>,
    value: Option<&str>,
) -> laravel::Result<EnvironmentVariableSummary> {
    services::get(organization_id, service_id).await?;

    let mut variable = EnvironmentVariable::query()
        .filter(EnvironmentVariable::id.eq(variable_id))
        .filter(EnvironmentVariable::service_id.eq(service_id))
        .first()
        .await?
        .or_abort(404)?;

    let new_key = match key {
        Some(key) => Some(normalize_key(key)?),
        None => None,
    };
    let new_value = match value {
        Some(value) => Some(normalize_value(value)?),
        None => None,
    };

    if new_key.is_none() && new_value.is_none() {
        return Err(invalid("Enter the key or value you want to change."));
    }

    if let Some(key) = new_key.as_ref() {
        let duplicate = db::table("environment_variable")
            .filter(col("serviceId").eq(service_id) & col("key").eq(key) & col("id").ne(variable_id))
            .exists()
            .await?;
        if duplicate {
            return Err(DuplicateKey.into());
        }
    }

    let ciphertext = match new_value {
        Some(value) => secrets::encrypt(&value)?,
        None => variable.value_ciphertext.clone(),
    };
    let key = new_key.clone().unwrap_or_else(|| variable.key.clone());

    laravel::model::update!(variable {
        key: key.clone(),
        value_ciphertext: ciphertext.clone(),
    })
    .await?;

    bump_revision(service_id).await?;

    audit::record(
        "environment_variable.updated",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "serviceId": service_id, "variableId": variable_id, "key": variable.key }),
    )
    .await?;

    let updated = EnvironmentVariable::find(variable_id).await?.or_abort(404)?;

    Ok(updated.into())
}

pub async fn delete_variable(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    variable_id: &str,
) -> laravel::Result<EnvironmentVariableSummary> {
    services::get(organization_id, service_id).await?;

    let variable = EnvironmentVariable::query()
        .filter(EnvironmentVariable::id.eq(variable_id))
        .filter(EnvironmentVariable::service_id.eq(service_id))
        .first()
        .await?
        .or_abort(404)?;

    db::table("environment_variable")
        .filter(col("id").eq(variable_id))
        .delete()
        .await?;

    bump_revision(service_id).await?;

    audit::record(
        "environment_variable.deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "serviceId": service_id, "variableId": variable_id, "key": variable.key }),
    )
    .await?;

    Ok(variable.into())
}

pub async fn reveal(
    organization_id: &str,
    service_id: &str,
    actor_user_id: &str,
    variable_id: &str,
) -> laravel::Result<(String, String)> {
    services::get(organization_id, service_id).await?;

    let variable = EnvironmentVariable::query()
        .filter(EnvironmentVariable::id.eq(variable_id))
        .filter(EnvironmentVariable::service_id.eq(service_id))
        .first()
        .await?
        .or_abort(404)?;

    let value = secrets::decrypt(&variable.value_ciphertext)?;

    audit::record(
        "environment_variable.revealed",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "serviceId": service_id, "variableId": variable_id, "key": variable.key }),
    )
    .await?;

    Ok((variable.key, value))
}

/// Every variable in plaintext, for the Deploy request only. Never serialize
/// this for the dashboard: the page uses the masked summaries instead.
pub async fn decrypt_all(service_id: &str) -> laravel::Result<Vec<(String, String)>> {
    let variables = EnvironmentVariable::query()
        .filter(EnvironmentVariable::service_id.eq(service_id))
        .order_by(EnvironmentVariable::key)
        .get()
        .await?;

    variables
        .into_iter()
        .map(|variable| {
            let value = secrets::decrypt(&variable.value_ciphertext)?;
            Ok((variable.key, value))
        })
        .collect()
}
