use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::time::Timestamp;
use serde::Serialize;

#[derive(Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
struct NodeHealthAggregate {
    total: i64,
    healthy: i64,
}

#[derive(Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
struct PublicIncident {
    id: String,
    title: String,
    severity: String,
    status: String,
    services: serde_json::Value,
    #[db(rename = "startedAt")]
    started_at: Timestamp,
    #[db(rename = "resolvedAt")]
    resolved_at: Option<Timestamp>,
    #[db(rename = "latestNote")]
    latest_note: Option<String>,
}

/// Public platform status page summarizing database reachability, aggregate
/// Node Agent health, and active/recent incidents without leaking internal IDs.
pub async fn show() -> laravel::Result<Page> {
    let db_ok = db::query!(r#"SELECT 1"#).scalar::<i32>().await.is_ok();

    let nodes = db::query!(
        r#"SELECT count(*)::bigint AS "total",
                  count(*) FILTER (WHERE "status" = 'healthy')::bigint AS "healthy"
           FROM "node""#
    )
    .select_one_as::<NodeHealthAggregate>()
    .await
    .ok()
    .flatten()
    .unwrap_or(NodeHealthAggregate { total: 0, healthy: 0 });

    let incidents = db::query!(
        r#"SELECT i."id", i."title", i."severity", i."status", i."services", i."startedAt", i."resolvedAt",
                  (SELECT e."message"
                   FROM "admin_incident_event" e
                   WHERE e."incidentId" = i."id"
                   ORDER BY e."createdAt" DESC
                   LIMIT 1) AS "latestNote"
           FROM "admin_incident" i
           ORDER BY i."startedAt" DESC
           LIMIT 20"#
    )
    .select_as::<PublicIncident>()
    .await
    .unwrap_or_default();

    let has_critical = incidents
        .iter()
        .any(|incident| incident.status != "resolved" && incident.severity == "critical");
    let has_open_incident = incidents.iter().any(|incident| incident.status != "resolved");

    let overall = if !db_ok || has_critical || (nodes.total > 0 && nodes.healthy == 0) {
        "outage"
    } else if has_open_incident || nodes.healthy < nodes.total {
        "degraded"
    } else {
        "operational"
    };

    Ok(inertia::render(
        "Status",
        props! {
            overall,
            database => if db_ok { "operational" } else { "outage" },
            nodes_healthy => nodes.healthy,
            nodes_total => nodes.total,
            incidents,
        },
    ))
}
