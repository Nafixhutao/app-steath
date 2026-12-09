use laravel::db;
use laravel::errors::Status;

use crate::platform::audit;

const SEVERITIES: [&str; 3] = ["info", "warning", "critical"];
const STATUSES: [&str; 4] = ["investigating", "identified", "monitoring", "resolved"];
const KINDS: [&str; 7] = [
    "alert",
    "deployment",
    "restart",
    "backup",
    "configuration",
    "monitor",
    "note",
];

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidIncident(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("Incident not found.")]
#[status(404)]
pub struct IncidentNotFound;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidIncident(message.into()))
}

/// Creates the incident and its first timeline note in one transaction, so the
/// board never shows an incident with no history.
pub async fn create(
    title: &str,
    severity: &str,
    status: &str,
    services: &[String],
    message: Option<&str>,
    actor_user_id: &str,
) -> laravel::Result<String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 200 {
        return Err(invalid("The incident title is required, at most 200 characters."));
    }
    if !SEVERITIES.contains(&severity) {
        return Err(invalid("Unknown incident severity."));
    }
    if !STATUSES.contains(&status) {
        return Err(invalid("Unknown incident status."));
    }

    let mut services_clean = Vec::with_capacity(services.len());
    for service in services {
        let service = service.trim();
        if service.is_empty() || service.len() > 200 {
            return Err(invalid("The Service name on the incident is invalid."));
        }
        services_clean.push(service.to_owned());
    }

    let services_value = serde_json::json!(services_clean);
    let title = title.to_owned();
    let severity_value = severity.to_owned();
    let status_value = status.to_owned();
    let message = message
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let actor = actor_user_id.to_owned();

    let id = db::transaction(async move |_| {
        #[derive(laravel::db::FromRow)]
        struct Inserted {
            id: String,
        }

        let inserted = db::query!(
            r#"INSERT INTO "admin_incident" ("id", "title", "severity", "status", "services",
                 "startedAt", "createdByAccountId")
               VALUES (gen_random_uuid()::text, {title}, {severity_value}, {status_value}, {services_value},
                 now(), {actor})
               RETURNING "id""#
        )
        .insert_returning_as::<Inserted>()
        .await?
        .ok_or_else(|| laravel::Error::msg("The Incident was not saved."))?;

        if let Some(message) = message {
            let incident_id = inserted.id.clone();
            let actor = actor.clone();
            db::query!(
                r#"INSERT INTO "admin_incident_event" ("id", "incidentId", "kind", "message", "actorAccountId")
                   VALUES (gen_random_uuid()::text, {incident_id}, 'note', {message}, {actor})"#
            )
            .statement()
            .await?;
        }

        Ok(inserted.id)
    })
    .await?;

    audit::record_platform(
        "platform.incident.created",
        actor_user_id,
        serde_json::json!({ "incidentId": id, "severity": severity, "status": status }),
    )
    .await?;

    Ok(id)
}

/// Changes the incident status and records the transition so the timeline
/// explains why the public Status Page changed.
pub async fn update_status(incident_id: &str, status: &str, actor_user_id: &str) -> laravel::Result<()> {
    if !STATUSES.contains(&status) {
        return Err(invalid("Unknown incident status."));
    }

    let id = incident_id;
    let resolved = status == "resolved";
    #[derive(laravel::db::FromRow)]
    #[allow(dead_code)]
    struct Updated {
        id: String,
    }

    let updated = db::query!(
        r#"UPDATE "admin_incident"
           SET "status" = {status},
               "resolvedAt" = CASE WHEN {resolved} THEN COALESCE("resolvedAt", now()) ELSE NULL END,
               "updatedAt" = now()
           WHERE "id" = {id} RETURNING "id""#
    )
    .insert_returning_as::<Updated>()
    .await?;

    if updated.is_none() {
        return Err(IncidentNotFound.into());
    }

    add_event(
        incident_id,
        "note",
        &format!("Status changed to {status}."),
        Some(actor_user_id),
    )
    .await?;

    audit::record_platform(
        "platform.incident.updated",
        actor_user_id,
        serde_json::json!({ "incidentId": incident_id, "status": status }),
    )
    .await
}

/// Appends one timeline entry. `actor` is `None` for a system-generated note.
pub async fn add_event(
    incident_id: &str,
    kind: &str,
    message: &str,
    actor_user_id: Option<&str>,
) -> laravel::Result<()> {
    if !KINDS.contains(&kind) {
        return Err(invalid("The incident event type is unknown."));
    }

    let message = message.trim();
    if message.is_empty() || message.chars().count() > 2000 {
        return Err(invalid(
            "The incident event message is required, at most 2000 characters.",
        ));
    }

    let id = incident_id;
    let exists = db::query!(r#"SELECT 1 FROM "admin_incident" WHERE "id" = {id} LIMIT 1"#)
        .scalar::<i32>()
        .await?;
    if exists.is_none() {
        return Err(IncidentNotFound.into());
    }

    db::query!(
        r#"INSERT INTO "admin_incident_event" ("id", "incidentId", "kind", "message", "actorAccountId")
           VALUES (gen_random_uuid()::text, {id}, {kind}, {message}, {actor_user_id})"#
    )
    .statement()
    .await?;

    Ok(())
}
