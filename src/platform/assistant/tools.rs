use laravel::db;
use serde::Serialize;
use serde_json::{Value, json};

use crate::platform::assistant::messages::{estimate, truncate};

/// The assistant's entire read surface. Every tool wraps SQL the admin console
/// already trusts, never selects a credential column, caps rows and characters,
/// and names the page that shows the same data.
pub const MAX_OUTPUT_CHARS: usize = 12_000;

#[derive(Clone, Debug)]
pub struct ToolOutcome {
    pub ok: bool,
    pub output: String,
    pub summary: Option<String>,
    pub href: Option<String>,
    pub truncated: bool,
    pub error: Option<String>,
}

/// OpenAI-shaped function definitions.
#[must_use]
pub fn definitions() -> Value {
    let limit = json!({
        "type": "integer",
        "minimum": 1,
        "maximum": 50,
        "description": "Rows to return, max 50."
    });
    let window = json!({
        "type": "integer",
        "minimum": 5,
        "maximum": 10080,
        "description": "Look-back window in minutes (max 10080). Defaults to 1440."
    });

    json!([
        {
            "type": "function",
            "function": {
                "name": "platform_overview",
                "description": "Platform health right now: instance status, components, operation counters, and the most recent deployments.",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "list_deployments",
                "description": "List deployments across every Organization, newest first, optionally filtered by status.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "status": {
                            "type": "string",
                            "enum": ["queued", "building", "deploying", "running", "failed", "cancelled"]
                        },
                        "windowMinutes": window,
                        "limit": limit
                    },
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_deployment",
                "description": "Read one deployment by id: status, commit, image, error message, and the tail of its build log.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "deploymentId": { "type": "string", "minLength": 1, "maxLength": 120 }
                    },
                    "required": ["deploymentId"],
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "list_operations",
                "description": "Recent operations (build, deploy, backup, and other worker jobs) with status, duration, and error.",
                "parameters": {
                    "type": "object",
                    "properties": { "windowMinutes": window, "limit": limit },
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "list_error_groups",
                "description": "Grouped errors from failed jobs and deployments, with occurrence counts and first/last seen.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "windowHours": { "type": "integer", "minimum": 1, "maximum": 720 }
                    },
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "list_incidents",
                "description": "Incidents with severity, status, affected services, and their event timeline.",
                "parameters": {
                    "type": "object",
                    "properties": { "limit": limit },
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "list_abuse_reports",
                "description": "Abuse reports with category, status, and the reported URL.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "status": {
                            "type": "string",
                            "enum": ["new", "triaged", "resolved", "dismissed"]
                        },
                        "limit": limit
                    },
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "list_scan_findings",
                "description": "Security scanner findings (Trivy/ClamAV) with severity, the affected service, deployment, and commit.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "urgentOnly": { "type": "boolean" },
                        "limit": limit
                    },
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "search_accounts",
                "description": "Find accounts by email or name (partial match). Use it to answer 'does this user exist' or 'when did they sign up'.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "minLength": 2, "maxLength": 120 },
                        "limit": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 20
                        }
                    },
                    "required": ["query"],
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "infrastructure_health",
                "description": "Host CPU/memory/disk, PostgreSQL connections and cache hit ratio, and Redis connections and memory, with a downsampled history.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "windowMinutes": { "type": "integer", "minimum": 5, "maximum": 1440 }
                    },
                    "additionalProperties": false
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "status_page",
                "description": "The public status page: components, whether it is public, and which incidents are published.",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "search_build_logs",
                "description": "Full-text search across all Build logs for a string such as an error code or package name.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "search": { "type": "string", "minLength": 2, "maxLength": 160 },
                        "windowHours": { "type": "integer", "minimum": 1, "maximum": 720 },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 100 }
                    },
                    "required": ["search"],
                    "additionalProperties": false
                }
            }
        }
    ])
}

pub fn names() -> Vec<&'static str> {
    vec![
        "platform_overview",
        "list_deployments",
        "get_deployment",
        "list_operations",
        "list_error_groups",
        "list_incidents",
        "list_abuse_reports",
        "list_scan_findings",
        "search_accounts",
        "infrastructure_health",
        "status_page",
        "search_build_logs",
    ]
}

/// Runs a tool in this process, scoped to the acting Platform Admin.
pub async fn execute(name: &str, input: &Value, admin_user_id: &str, max_chars: usize) -> ToolOutcome {
    let max_chars = tool_budget(name, max_chars);
    let outcome = match name {
        "platform_overview" => platform_overview(max_chars).await,
        "list_deployments" => list_deployments(input, max_chars).await,
        "get_deployment" => get_deployment(input, max_chars).await,
        "list_operations" => list_operations(input, max_chars).await,
        "list_error_groups" => list_error_groups(input, max_chars).await,
        "list_incidents" => list_incidents(input, admin_user_id, max_chars).await,
        "list_abuse_reports" => list_abuse_reports(input, max_chars).await,
        "list_scan_findings" => list_scan_findings(input, max_chars).await,
        "search_accounts" => search_accounts(input, max_chars).await,
        "infrastructure_health" => infrastructure_health(input, max_chars).await,
        "status_page" => status_page(max_chars).await,
        "search_build_logs" => search_build_logs(input, max_chars).await,
        _ => {
            return failed(format!("Unknown tool: {name}. Available: {}", names().join(", ")), None);
        }
    };

    match outcome {
        Ok(outcome) => outcome,
        Err(error) => failed(format!("{name} tidak bisa membaca data saat ini: {error}"), None),
    }
}

fn tool_budget(name: &str, base: usize) -> usize {
    let (numerator, denominator) = match name {
        "platform_overview" | "status_page" | "search_accounts" => (1, 3),
        "get_deployment" | "list_deployments" | "list_operations" | "list_error_groups" | "list_incidents"
        | "list_abuse_reports" | "list_scan_findings" | "search_build_logs" => (2, 3),
        "infrastructure_health" => (2, 1),
        _ => (1, 1),
    };
    base.saturating_mul(numerator) / denominator
}

fn finish(href: &str, data: Value, summary: String, extra: bool, max_chars: usize) -> ToolOutcome {
    let (output, shaped) = shape(data, max_chars);
    ToolOutcome {
        ok: true,
        output,
        summary: Some(truncate(&summary, 160, "…")),
        href: Some(href.to_owned()),
        truncated: shaped || extra,
        error: None,
    }
}

fn rejected(href: &str, data: Value, summary: &str, max_chars: usize) -> ToolOutcome {
    let (output, shaped) = shape(data, max_chars);
    ToolOutcome {
        ok: false,
        output,
        summary: Some(truncate(summary, 160, "…")),
        href: Some(href.to_owned()),
        truncated: shaped,
        error: Some(summary.to_owned()),
    }
}

fn failed(message: String, href: Option<&str>) -> ToolOutcome {
    ToolOutcome {
        ok: false,
        output: json!({ "error": message }).to_string(),
        summary: None,
        href: href.map(str::to_owned),
        truncated: false,
        error: Some(message),
    }
}

/// Serialises a value for the model. A value still too large is replaced by a
/// valid JSON preview, because truncating raw JSON would hand the model
/// unparseable text.
fn shape(value: Value, max_chars: usize) -> (String, bool) {
    let text = value.to_string();
    let original = text.chars().count();
    if original <= max_chars {
        return (text, false);
    }
    let preview = truncate(&text, max_chars.saturating_sub(400), "");
    let shown = preview.chars().count();
    let wrapped = json!({
        "truncated": true,
        "originalCharacters": original,
        "shownCharacters": shown,
        "note": format!(
            "This result was {original} characters, over the {max_chars}-character budget; only the first {shown} characters are shown. Narrow the query to see the rest."
        ),
        "preview": preview,
    });
    (wrapped.to_string(), true)
}

fn count(input: &Value, key: &str, fallback: i64, max: i64) -> i64 {
    input.get(key).and_then(Value::as_i64).unwrap_or(fallback).clamp(1, max)
}

fn text(input: &Value, key: &str) -> Option<String> {
    let value = input.get(key)?.as_str()?.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

fn flag(input: &Value, key: &str) -> bool {
    input.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/* -------------------------------------------------------------------------- */

#[derive(laravel::db::FromRow)]
struct DeploymentRow {
    id: String,
    #[db(rename = "serviceId")]
    service_id: String,
    #[db(rename = "serviceName")]
    service_name: String,
    #[db(rename = "projectId")]
    project_id: String,
    #[db(rename = "projectName")]
    project_name: String,
    #[db(rename = "organizationId")]
    organization_id: String,
    #[db(rename = "organizationName")]
    organization_name: String,
    status: String,
    #[db(rename = "commitSha")]
    commit_sha: Option<String>,
    #[db(rename = "imageRef")]
    image_ref: Option<String>,
    #[db(rename = "errorMessage")]
    error_message: Option<String>,
    #[db(rename = "createdAt")]
    created_at: laravel::time::Timestamp,
    #[db(rename = "startedAt")]
    started_at: Option<laravel::time::Timestamp>,
    #[db(rename = "finishedAt")]
    finished_at: Option<laravel::time::Timestamp>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeploymentView {
    id: String,
    service_id: String,
    service_name: String,
    project_id: String,
    project_name: String,
    organization_id: String,
    organization_name: String,
    status: String,
    commit_sha: Option<String>,
    image_ref: Option<String>,
    error_message: Option<String>,
    created_at: laravel::time::Timestamp,
    started_at: Option<laravel::time::Timestamp>,
    finished_at: Option<laravel::time::Timestamp>,
}

impl From<DeploymentRow> for DeploymentView {
    fn from(row: DeploymentRow) -> Self {
        Self {
            id: row.id,
            service_id: row.service_id,
            service_name: row.service_name,
            project_id: row.project_id,
            project_name: row.project_name,
            organization_id: row.organization_id,
            organization_name: row.organization_name,
            status: row.status,
            commit_sha: row.commit_sha,
            image_ref: row.image_ref,
            error_message: row.error_message.map(|error| truncate(&error, 500, "…")),
            created_at: row.created_at,
            started_at: row.started_at,
            finished_at: row.finished_at,
        }
    }
}

async fn list_deployments(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let status = text(input, "status");
    let window = count(input, "windowMinutes", 1_440, 10_080) as i32;
    let limit = count(input, "limit", 25, 50);

    let rows = db::query!(
        r#"SELECT d."id",
                 s."id" AS "serviceId", s."name" AS "serviceName",
                 p."id" AS "projectId", p."name" AS "projectName",
                 o."id" AS "organizationId", o."name" AS "organizationName",
                 d."status", d."commitSha", d."imageRef", d."errorMessage",
                 d."createdAt", d."startedAt", d."finishedAt"
           FROM "deployment" d
           JOIN "service" s ON s."id" = d."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           JOIN "organization" o ON o."id" = p."organizationId"
           WHERE ({status}::text IS NULL OR d."status" = {status})
             AND d."createdAt" >= now() - make_interval(mins => {window})
           ORDER BY d."createdAt" DESC
           LIMIT {limit}"#
    )
    .select_as::<DeploymentRow>()
    .await?;

    let total = db::query!(
        r#"SELECT count(*)::bigint
           FROM "deployment" d
           WHERE ({status}::text IS NULL OR d."status" = {status})
             AND d."createdAt" >= now() - make_interval(mins => {window})"#
    )
    .select_as::<i64>()
    .await?
    .first()
    .copied()
    .unwrap_or(0);

    let items: Vec<DeploymentView> = rows.into_iter().map(DeploymentView::from).collect();
    let failed = items.iter().filter(|item| item.status == "failed").count();
    let summary = format!(
        "{} of {total} deployments shown{}",
        items.len(),
        if failed > 0 {
            format!(", {failed} failed")
        } else {
            String::new()
        }
    );

    Ok(finish(
        "/admin/runs",
        json!({ "total": total, "returned": items.len(), "items": items }),
        summary,
        total > items.len() as i64,
        max_chars,
    ))
}

async fn get_deployment(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let Some(id) = text(input, "deploymentId") else {
        return Ok(rejected(
            "/admin/runs",
            json!({ "error": "invalid_tool_input", "issues": [{ "path": "deploymentId", "message": "Required" }] }),
            "Invalid input for get_deployment",
            max_chars,
        ));
    };

    let row = db::query!(
        r#"SELECT d."id",
                 s."id" AS "serviceId", s."name" AS "serviceName",
                 p."id" AS "projectId", p."name" AS "projectName",
                 o."id" AS "organizationId", o."name" AS "organizationName",
                 d."status", d."commitSha", d."imageRef", d."errorMessage",
                 d."createdAt", d."startedAt", d."finishedAt"
           FROM "deployment" d
           JOIN "service" s ON s."id" = d."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           JOIN "organization" o ON o."id" = p."organizationId"
           WHERE d."id" = {id}"#
    )
    .select_as::<DeploymentRow>()
    .await?
    .into_iter()
    .next();

    let Some(row) = row else {
        return Ok(rejected(
            "/admin/runs",
            json!({ "error": "deployment_not_found", "deploymentId": id }),
            "Deployment not found",
            max_chars,
        ));
    };

    let deployment = DeploymentView::from(row);
    let total = db::query!(r#"SELECT count(*)::bigint FROM "build_log" WHERE "deploymentId" = {id}"#)
        .select_as::<i64>()
        .await?
        .first()
        .copied()
        .unwrap_or(0);
    let tail = db::query!(
        r#"SELECT "message" FROM (
               SELECT "message", "sequence" FROM "build_log"
               WHERE "deploymentId" = {id}
               ORDER BY "sequence" DESC
               LIMIT 120
           ) recent
           ORDER BY "sequence""#
    )
    .select_as::<String>()
    .await?
    .into_iter()
    .map(|line| truncate(&line, 400, "…"))
    .collect::<Vec<_>>();

    let summary = format!(
        "{} {}{}",
        deployment.service_name,
        deployment.status,
        deployment
            .error_message
            .as_deref()
            .map(|error| format!(": {}", truncate(error, 120, "…")))
            .unwrap_or_default()
    );

    Ok(finish(
        "/admin/runs",
        json!({
            "deployment": deployment,
            "buildLog": { "totalLines": total, "tail": tail },
        }),
        summary,
        total > tail.len() as i64,
        max_chars,
    ))
}

#[derive(laravel::db::FromRow, Serialize)]
struct OperationRow {
    id: String,
    kind: String,
    name: String,
    project_id: Option<String>,
    project_name: Option<String>,
    status: String,
    started_at: Option<String>,
    finished_at: Option<String>,
    duration_ms: i64,
    error: Option<String>,
    created_at: String,
}

async fn list_operations(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let window = count(input, "windowMinutes", 1_440, 10_080) as i32;
    let limit = count(input, "limit", 50, 50);

    let rows = db::query!(
        r#"SELECT * FROM (
            SELECT
              d."id",
              'app_deployment' AS kind,
              'deploy ' || s."name" AS name,
              p."id" AS "project_id",
              p."name" AS "project_name",
              d."status",
              to_char(d."startedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "started_at",
              to_char(d."finishedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "finished_at",
              GREATEST(0, (EXTRACT(EPOCH FROM (COALESCE(d."finishedAt", now()) - d."startedAt")) * 1000)::bigint) AS "duration_ms",
              d."errorMessage" AS error,
              to_char(d."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "created_at"
            FROM "deployment" d
            JOIN "service" s ON s."id" = d."serviceId"
            JOIN "project" p ON p."id" = s."projectId"
            WHERE d."createdAt" >= now() - make_interval(mins => {window})
            UNION ALL
            SELECT
              j."id",
              j."type" AS kind,
              j."type" || ' ' || COALESCE(
                j."payload"->>'deploymentId',
                j."payload"->>'backupId',
                j."payload"->>'restoreId',
                j."id"
              ) AS name,
              NULL::text AS "project_id",
              NULL::text AS "project_name",
              j."status",
              to_char(j."lockedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "started_at",
              CASE
                WHEN j."status" IN ('succeeded', 'failed', 'cancelled')
                  THEN to_char(j."updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
              END AS "finished_at",
              GREATEST(0, (EXTRACT(EPOCH FROM (
                CASE
                  WHEN j."status" IN ('succeeded', 'failed', 'cancelled')
                    THEN j."updatedAt" - COALESCE(j."lockedAt", j."createdAt")
                  ELSE now() - COALESCE(j."lockedAt", j."createdAt")
                END
              )) * 1000)::bigint) AS "duration_ms",
              j."lastError" AS error,
              to_char(j."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "created_at"
            FROM "job" j
            WHERE j."createdAt" >= now() - make_interval(mins => {window})
          ) operations
          ORDER BY "created_at" DESC
          LIMIT {limit}"#
    )
    .select_as::<OperationRow>()
    .await?;

    let failed = rows.iter().filter(|row| row.status == "failed").count();
    let summary = format!(
        "{} operations{}",
        rows.len(),
        if failed > 0 {
            format!(", {failed} failed")
        } else {
            String::new()
        }
    );

    Ok(finish(
        "/admin/runs",
        json!({ "items": rows }),
        summary,
        false,
        max_chars,
    ))
}

#[derive(laravel::db::FromRow)]
struct ErrorRow {
    kind: String,
    message: String,
    first_seen: String,
    last_seen: String,
    occurrence_count: i64,
}

async fn list_error_groups(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let hours = count(input, "windowHours", 24, 720) as i32;

    let rows = db::query!(
        r#"SELECT * FROM (
            SELECT
              'deployment' AS kind,
              COALESCE(d."errorMessage", 'Deployment failed') AS message,
              to_char(min(COALESCE(d."startedAt", d."createdAt")) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "first_seen",
              to_char(max(COALESCE(d."finishedAt", d."startedAt", d."createdAt")) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "last_seen",
              count(*)::bigint AS "occurrence_count"
            FROM "deployment" d
            WHERE d."status" = 'failed'
              AND d."errorMessage" IS NOT NULL
              AND d."createdAt" >= now() - make_interval(hours => {hours})
            GROUP BY COALESCE(d."errorMessage", 'Deployment failed')
            UNION ALL
            SELECT
              'job' AS kind,
              COALESCE(j."lastError", 'Job failed') AS message,
              to_char(min(j."createdAt") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "first_seen",
              to_char(max(j."updatedAt") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "last_seen",
              count(*)::bigint AS "occurrence_count"
            FROM "job" j
            WHERE j."status" = 'failed'
              AND j."lastError" IS NOT NULL
              AND j."createdAt" >= now() - make_interval(hours => {hours})
            GROUP BY j."type", COALESCE(j."lastError", 'Job failed')
          ) failures
          ORDER BY "last_seen" DESC
          LIMIT 250"#
    )
    .select_as::<ErrorRow>()
    .await?;

    let total = rows.len();
    let items: Vec<Value> = rows
        .into_iter()
        .take(50)
        .map(|row| {
            json!({
                "fingerprint": format!("{}:{}", row.kind, truncate(&row.message, 160, "")),
                "service": if row.kind == "job" { "worker" } else { "build" },
                "error_type": error_type_of(&row.message),
                "message": row.message,
                "status": "open",
                "first_seen": row.first_seen,
                "last_seen": row.last_seen,
                "occurrence_count": row.occurrence_count,
            })
        })
        .collect();

    Ok(finish(
        "/admin/errors",
        Value::Array(items),
        format!("{total} error groups"),
        total > 50,
        max_chars,
    ))
}

fn error_type_of(message: &str) -> String {
    let first = message.split_whitespace().next().unwrap_or_default();
    let cleaned = first.trim_end_matches(':');
    if cleaned.ends_with("Error") || cleaned.ends_with("Exception") || cleaned.ends_with("Failure") {
        cleaned.to_owned()
    } else {
        "DeploymentError".to_owned()
    }
}

#[derive(laravel::db::FromRow)]
struct IncidentRow {
    id: String,
    title: String,
    severity: String,
    status: String,
    services: Value,
    started_at: String,
    resolved_at: Option<String>,
    created_by_account_id: Option<String>,
    created_at: String,
    updated_at: String,
    events: Value,
}

async fn list_incidents(input: &Value, admin_user_id: &str, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let limit = count(input, "limit", 25, 50);

    let rows = db::query!(
        r#"SELECT i."id",
                 i."title",
                 i."severity",
                 i."status",
                 i."services",
                 to_char(i."startedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "started_at",
                 to_char(i."resolvedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "resolved_at",
                 i."createdByAccountId" AS "created_by_account_id",
                 to_char(i."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "created_at",
                 to_char(i."updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updated_at",
                 COALESCE((
                   SELECT jsonb_agg(
                     jsonb_build_object(
                       'id', e."id",
                       'incident_id', e."incidentId",
                       'kind', e."kind",
                       'message', e."message",
                       'actor_account_id', e."actorAccountId",
                       'created_at', to_char(e."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                     ) ORDER BY e."createdAt" ASC
                   )
                   FROM "admin_incident_event" e
                   WHERE e."incidentId" = i."id"
                 ), '[]'::jsonb) AS "events"
          FROM "admin_incident" i
          ORDER BY i."startedAt" DESC
          LIMIT {limit}"#
    )
    .select_as::<IncidentRow>()
    .await?;

    let admin_email = db::query!(r#"SELECT "email" FROM "user" WHERE "id" = {admin_user_id}"#)
        .select_as::<String>()
        .await?
        .first()
        .cloned()
        .unwrap_or_default();
    let open = rows.iter().filter(|row| row.status != "resolved").count();
    let items = rows
        .into_iter()
        .map(|row| {
            json!({
                "id": row.id,
                "title": row.title,
                "severity": row.severity,
                "status": row.status,
                "services": row.services,
                "started_at": row.started_at,
                "resolved_at": row.resolved_at,
                "created_by_account_id": row.created_by_account_id,
                "events": row.events,
                "created_at": row.created_at,
                "updated_at": row.updated_at,
                "admin_email": admin_email,
            })
        })
        .collect::<Vec<_>>();

    let count = items.len();
    Ok(finish(
        "/admin/incidents",
        Value::Array(items),
        format!("{count} incidents, {open} unresolved"),
        false,
        max_chars,
    ))
}

#[derive(laravel::db::FromRow)]
struct AbuseRow {
    id: String,
    target_url: String,
    category: String,
    description: Option<String>,
    status: String,
    created_at: String,
    updated_at: String,
}

async fn list_abuse_reports(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let status = text(input, "status");
    let limit = count(input, "limit", 25, 50) as usize;

    let rows = db::query!(
        r#"SELECT "id", "targetUrl" AS "target_url", "category", "description", "status",
                  to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "created_at",
                  to_char("updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updated_at"
           FROM "abuse_report"
           WHERE ({status}::text IS NULL OR "status" = {status})
           ORDER BY "createdAt" DESC
           LIMIT 500"#
    )
    .select_as::<AbuseRow>()
    .await?;

    let open = rows.iter().filter(|row| row.status == "new").count();
    let total = rows.len();
    let items = rows
        .into_iter()
        .take(limit)
        .map(|row| {
            json!({
                "id": row.id,
                "targetUrl": row.target_url,
                "category": row.category,
                "description": truncate(&row.description.unwrap_or_default(), 600, "…"),
                "reporterEmail": null,
                "status": row.status,
                "createdAt": row.created_at,
                "updatedAt": row.updated_at,
            })
        })
        .collect::<Vec<_>>();

    Ok(finish(
        "/admin/abuse-reports",
        Value::Array(items),
        format!("{total} reports, {open} new"),
        total > limit,
        max_chars,
    ))
}

#[derive(laravel::db::FromRow)]
struct FindingRow {
    id: String,
    deployment_id: String,
    scanner: String,
    severity: String,
    title: String,
    details: Value,
    urgent: bool,
    created_at: String,
    organization_id: String,
    organization_name: String,
    project_id: String,
    project_name: String,
    service_id: String,
    service_name: String,
    commit_sha: Option<String>,
    image_ref: Option<String>,
}

async fn list_scan_findings(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let urgent_only = flag(input, "urgentOnly");
    let limit = count(input, "limit", 25, 50);

    let rows = db::query!(
        r#"SELECT f."id", f."deploymentId" AS "deployment_id", f."scanner", f."severity", f."title",
                  f."details", f."urgent",
                  to_char(f."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "created_at",
                  o."id" AS "organization_id", o."name" AS "organization_name",
                  p."id" AS "project_id", p."name" AS "project_name",
                  s."id" AS "service_id", s."name" AS "service_name",
                  d."commitSha" AS "commit_sha", d."imageRef" AS "image_ref"
           FROM "scan_finding" f
           JOIN "deployment" d ON d."id" = f."deploymentId"
           JOIN "service" s ON s."id" = d."serviceId"
           JOIN "project" p ON p."id" = s."projectId"
           JOIN "organization" o ON o."id" = p."organizationId"
           WHERE (NOT {urgent_only}::boolean OR f."urgent")
           ORDER BY f."urgent" DESC, f."createdAt" DESC
           LIMIT {limit}"#
    )
    .select_as::<FindingRow>()
    .await?;

    #[derive(laravel::db::FromRow)]
    struct FindingCounts {
        total: i64,
        urgent: i64,
    }
    let counts = db::query!(
        r#"SELECT count(*)::bigint AS total,
                  count(*) FILTER (WHERE "urgent")::bigint AS urgent
           FROM "scan_finding""#
    )
    .select_as::<FindingCounts>()
    .await?
    .into_iter()
    .next()
    .unwrap_or(FindingCounts { total: 0, urgent: 0 });

    let findings = rows
        .into_iter()
        .map(|row| {
            json!({
                "id": row.id,
                "deploymentId": row.deployment_id,
                "scanner": row.scanner,
                "severity": row.severity,
                "title": row.title,
                "details": truncate(&row.details.to_string(), 600, "…"),
                "urgent": row.urgent,
                "createdAt": row.created_at,
                "organizationId": row.organization_id,
                "organizationName": row.organization_name,
                "projectId": row.project_id,
                "projectName": row.project_name,
                "serviceId": row.service_id,
                "serviceName": row.service_name,
                "commitSha": row.commit_sha,
                "imageRef": row.image_ref,
            })
        })
        .collect::<Vec<_>>();

    Ok(finish(
        "/admin/findings",
        json!({ "urgent": counts.urgent, "total": counts.total, "findings": findings }),
        format!("{} findings, {} urgent", findings.len(), counts.urgent),
        counts.total > findings.len() as i64,
        max_chars,
    ))
}

#[derive(laravel::db::FromRow)]
struct AccountRow {
    id: String,
    email: String,
    name: Option<String>,
    email_verified: bool,
    created_at: String,
}

async fn search_accounts(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let Some(query) = text(input, "query") else {
        return Ok(rejected(
            "/admin/users",
            json!({ "error": "invalid_tool_input", "issues": [{ "path": "query", "message": "Required" }] }),
            "Invalid input for search_accounts",
            max_chars,
        ));
    };
    let limit = count(input, "limit", 10, 20);
    let pattern = format!("%{}%", escape_like(&query));

    let rows = db::query!(
        r#"SELECT "id", "email", "name", "emailVerified" AS "email_verified",
                  to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "created_at"
           FROM "user"
           WHERE "email" ILIKE {pattern} ESCAPE '!' OR "name" ILIKE {pattern} ESCAPE '!'
           ORDER BY "createdAt" DESC
           LIMIT {limit}"#
    )
    .select_as::<AccountRow>()
    .await?;

    let total = rows.len();
    let items = rows
        .into_iter()
        .map(|row| {
            json!({
                "id": row.id,
                "email": mask_email(&row.email),
                "name": row.name,
                "emailVerified": row.email_verified,
                "createdAt": row.created_at,
            })
        })
        .collect::<Vec<_>>();

    Ok(finish(
        "/admin/users",
        Value::Array(items),
        format!("{total} accounts matched \"{query}\""),
        false,
        max_chars,
    ))
}

fn mask_email(email: &str) -> String {
    match email.split_once('@') {
        Some((local, domain)) => {
            let first = local.chars().next().unwrap_or('*');
            format!("{first}***@{domain}")
        }
        None => "***".to_owned(),
    }
}

fn escape_like(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for character in value.chars() {
        if character == '!' || character == '%' || character == '_' {
            out.push('!');
        }
        out.push(character);
    }
    out
}

#[derive(laravel::db::FromRow)]
struct HostRow {
    timestamp: String,
    cpu_percent: f64,
    memory_used: f64,
    memory_total: f64,
    disk_used: f64,
    disk_total: f64,
}

#[derive(laravel::db::FromRow)]
struct DbRow {
    timestamp: String,
    connections: i64,
    max_connections: i64,
    active_queries: i64,
    cache_hit_ratio_known: bool,
    cache_hit_ratio_percent: f64,
    transactions_per_sec: f64,
    query_latency_ms: f64,
    replication_standbys: i64,
    database_size_bytes: f64,
    uptime_seconds: f64,
}

#[derive(laravel::db::FromRow)]
struct RedisRow {
    timestamp: String,
    connections: i64,
    max_clients: i64,
    ops_per_sec: f64,
    hit_rate_known: bool,
    hit_rate_percent: f64,
    memory_used_bytes: f64,
    memory_max_bytes: f64,
    keys: i64,
    uptime_seconds: f64,
}

async fn infrastructure_health(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let minutes = count(input, "windowMinutes", 180, 1_440) as i32;

    let host_rows = db::query!(
        r#"SELECT to_char(m."capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                  m."cpuPercent"::float8 AS "cpu_percent",
                  m."memoryUsedMb"::float8 AS "memory_used",
                  m."memoryTotalMb"::float8 AS "memory_total",
                  m."storageUsedMb"::float8 AS "disk_used",
                  m."storageTotalMb"::float8 AS "disk_total"
           FROM "node_host_metric" m
           WHERE m."nodeId" = (SELECT "id" FROM "node" ORDER BY "createdAt" LIMIT 1)
             AND m."capturedAt" >= now() - make_interval(mins => {minutes})
           ORDER BY m."capturedAt" ASC"#
    )
    .select_as::<HostRow>()
    .await?;

    let host: Vec<Value> = host_rows
        .into_iter()
        .map(|row| {
            let mib = |value: f64| (value * 1024.0 * 1024.0).round() as i64;
            json!({
                "timestamp": row.timestamp,
                "cpu_percent": row.cpu_percent,
                "memory_used_bytes": mib(row.memory_used),
                "memory_total_bytes": mib(row.memory_total),
                "disk_used_bytes": mib(row.disk_used),
                "disk_total_bytes": mib(row.disk_total),
                "network_rx_bytes_per_sec": 0,
                "network_tx_bytes_per_sec": 0,
            })
        })
        .collect();

    let db_rows = db::query!(
        r#"SELECT to_char("capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                  "connections"::bigint AS connections,
                  "maxConnections"::bigint AS "max_connections",
                  "activeQueries"::bigint AS "active_queries",
                  "cacheHitRatioKnown" AS "cache_hit_ratio_known",
                  COALESCE("cacheHitRatioPercent", 0)::float8 AS "cache_hit_ratio_percent",
                  COALESCE("transactionsPerSec", 0)::float8 AS "transactions_per_sec",
                  COALESCE("queryLatencyMs", 0)::float8 AS "query_latency_ms",
                  "replicationStandbys"::bigint AS "replication_standbys",
                  COALESCE("databaseSizeBytes", 0)::float8 AS "database_size_bytes",
                  COALESCE("uptimeSeconds", 0)::float8 AS "uptime_seconds"
           FROM "admin_db_metric"
           WHERE "capturedAt" >= now() - make_interval(mins => {minutes})
           ORDER BY "capturedAt" ASC"#
    )
    .select_as::<DbRow>()
    .await?;

    let database: Vec<Value> = db_rows
        .into_iter()
        .map(|row| {
            json!({
                "timestamp": row.timestamp,
                "connections": row.connections,
                "max_connections": row.max_connections,
                "active_queries": row.active_queries,
                "cache_hit_ratio_known": row.cache_hit_ratio_known,
                "cache_hit_ratio_percent": row.cache_hit_ratio_percent,
                "transactions_per_sec": row.transactions_per_sec,
                "query_latency_ms": row.query_latency_ms,
                "replication_standbys": row.replication_standbys,
                "database_size_bytes": row.database_size_bytes,
                "uptime_seconds": row.uptime_seconds,
            })
        })
        .collect();

    let redis_rows = db::query!(
        r#"SELECT to_char("capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                  "connections"::bigint AS connections,
                  "maxClients"::bigint AS "max_clients",
                  COALESCE("opsPerSec", 0)::float8 AS "ops_per_sec",
                  "hitRateKnown" AS "hit_rate_known",
                  COALESCE("hitRatePercent", 0)::float8 AS "hit_rate_percent",
                  COALESCE("memoryUsedBytes", 0)::float8 AS "memory_used_bytes",
                  COALESCE("memoryMaxBytes", 0)::float8 AS "memory_max_bytes",
                  "keys"::bigint AS keys,
                  COALESCE("uptimeSeconds", 0)::float8 AS "uptime_seconds"
           FROM "admin_redis_metric"
           WHERE "capturedAt" >= now() - make_interval(mins => {minutes})
           ORDER BY "capturedAt" ASC"#
    )
    .select_as::<RedisRow>()
    .await?;
    let redis: Vec<Value> = redis_rows
        .into_iter()
        .map(|row| {
            json!({
                "timestamp": row.timestamp,
                "connections": row.connections,
                "max_clients": row.max_clients,
                "ops_per_sec": row.ops_per_sec,
                "hit_rate_known": row.hit_rate_known,
                "hit_rate_percent": row.hit_rate_percent,
                "memory_used_bytes": row.memory_used_bytes,
                "memory_max_bytes": row.memory_max_bytes,
                "keys": row.keys,
                "uptime_seconds": row.uptime_seconds,
            })
        })
        .collect();

    let server_version = db::query!("SELECT version() AS version")
        .select_as::<String>()
        .await?
        .first()
        .cloned()
        .unwrap_or_default();

    let host_current = host.last().cloned();
    let db_current = database.last().cloned();
    let summary = format!(
        "host {}, db {}, redis {}",
        host_current
            .as_ref()
            .and_then(|sample| sample["cpu_percent"].as_f64())
            .map_or_else(|| "no samples".to_owned(), |cpu| format!("{cpu:.0}% CPU")),
        if server_version.is_empty() {
            "unreachable"
        } else {
            "reachable"
        },
        if redis.is_empty() { "unreachable" } else { "reachable" },
    );

    Ok(finish(
        "/admin/infrastructure",
        json!({
            "windowMinutes": minutes,
            "host": {
                "current": host_current,
                "history": sample_history(&host, 24),
                "samples": host.len(),
            },
            "database": {
                "current": db_current,
                "history": sample_history(&database, 24),
                "serverVersion": server_version,
                "reachable": !server_version.is_empty(),
            },
            "redis": {
                "current": redis.last().cloned(),
                "history": sample_history(&redis, 24),
                "serverVersion": "",
                "reachable": !redis.is_empty(),
            },
        }),
        summary,
        false,
        max_chars,
    ))
}

fn sample_history(history: &[Value], max: usize) -> Vec<Value> {
    if history.len() <= max {
        return history.to_vec();
    }
    let step = (history.len() as f64 / max as f64).ceil() as usize;
    history
        .iter()
        .enumerate()
        .filter(|(index, _)| index % step == 0)
        .map(|(_, item)| item.clone())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .take(max)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect()
}

#[derive(laravel::db::FromRow)]
struct NodeStatusRow {
    status: String,
    age_seconds: Option<i64>,
}

async fn status_page(max_chars: usize) -> laravel::Result<ToolOutcome> {
    let node = db::query!(
        r#"SELECT n."status" AS status,
                  EXTRACT(EPOCH FROM (now() - n."lastSeenAt"))::bigint AS "age_seconds"
           FROM "node" n
           ORDER BY n."createdAt"
           LIMIT 1"#
    )
    .select_as::<NodeStatusRow>()
    .await?
    .into_iter()
    .next();
    let agent_healthy = node
        .as_ref()
        .is_some_and(|node| node.status == "healthy" && node.age_seconds.is_some_and(|age| age <= 120));

    let incidents = db::query!(
        r#"SELECT "title" FROM "admin_incident"
           WHERE "status" <> 'resolved'
           ORDER BY "startedAt" DESC
           LIMIT 20"#
    )
    .select_as::<String>()
    .await?;

    let redis_ok = db::query!(r#"SELECT count(*)::bigint FROM "admin_redis_metric""#)
        .select_as::<i64>()
        .await?
        .first()
        .copied()
        .unwrap_or(0)
        > 0;

    let updated_at =
        db::query!(r#"SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updated_at""#)
            .select_as::<String>()
            .await?
            .first()
            .cloned()
            .unwrap_or_default();

    let components = json!([
        { "name": "API", "status": "operational" },
        { "name": "Database", "status": "operational" },
        { "name": "Cache", "status": if redis_ok { "operational" } else { "unavailable" } },
        { "name": "Agents", "status": if agent_healthy { "operational" } else { "unavailable" } },
    ]);

    Ok(finish(
        "/admin/status",
        json!({
            "name": "Stealth PaaS",
            "description": "Live service health for the Stealth platform control plane.",
            "is_public": false,
            "updated_at": updated_at,
            "components": components,
            "published_incidents": incidents,
        }),
        format!("{} components, {} published incidents", 4, incidents.len()),
        false,
        max_chars,
    ))
}

#[derive(laravel::db::FromRow)]
struct LogRow {
    timestamp: String,
    message: String,
}

async fn search_build_logs(input: &Value, max_chars: usize) -> laravel::Result<ToolOutcome> {
    let Some(search) = text(input, "search") else {
        return Ok(rejected(
            "/admin/logs",
            json!({ "error": "invalid_tool_input", "issues": [{ "path": "search", "message": "Required" }] }),
            "Invalid input for search_build_logs",
            max_chars,
        ));
    };
    let hours = count(input, "windowHours", 24, 720) as i32;
    let limit = count(input, "limit", 50, 100);
    let pattern = format!("%{}%", escape_like(&search));

    let rows = db::query!(
        r#"SELECT to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                  "message"
           FROM "build_log"
           WHERE "createdAt" >= now() - make_interval(hours => {hours})
             AND "message" ILIKE {pattern} ESCAPE '!'
           ORDER BY "createdAt" DESC
           LIMIT {limit}"#
    )
    .select_as::<LogRow>()
    .await?;

    let total = rows.len();
    let items = rows
        .into_iter()
        .map(|row| {
            json!({
                "timestamp": row.timestamp,
                "level": normalize_log_level(&row.message),
                "service": "build",
                "message": truncate(&row.message, 400, "…"),
            })
        })
        .collect::<Vec<_>>();

    Ok(finish(
        "/admin/logs",
        Value::Array(items),
        format!("{total} log lines matched \"{search}\""),
        false,
        max_chars,
    ))
}

fn normalize_log_level(message: &str) -> &'static str {
    let lower = message.to_ascii_lowercase();
    if lower.contains("error") || lower.contains("fatal") {
        "ERROR"
    } else if lower.contains("warn") {
        "WARN"
    } else if lower.contains("debug") {
        "DEBUG"
    } else {
        "INFO"
    }
}

#[derive(laravel::db::FromRow)]
struct JobCountRow {
    status: String,
    count: i64,
}

async fn platform_overview(max_chars: usize) -> laravel::Result<ToolOutcome> {
    let jobs = db::query!(r#"SELECT "status", count(*)::bigint AS "count" FROM "job" GROUP BY "status""#)
        .select_as::<JobCountRow>()
        .await?;
    let failed_jobs = jobs
        .iter()
        .find(|row| row.status == "failed")
        .map_or(0, |row| row.count);
    let running_jobs = jobs
        .iter()
        .find(|row| row.status == "running")
        .map_or(0, |row| row.count);

    let nodes = db::query!(
        r#"SELECT "status", EXTRACT(EPOCH FROM (now() - "lastSeenAt"))::bigint AS "age_seconds"
           FROM "node" ORDER BY "createdAt" LIMIT 1"#
    )
    .select_as::<NodeStatusRow>()
    .await?;
    let node = nodes.first();
    let node_status = node.map_or("missing", |row| row.status.as_str());
    let agent_healthy =
        node.is_some_and(|row| row.status == "healthy" && row.age_seconds.is_some_and(|age| age <= 120));

    let recent = db::query!(
        r#"SELECT d."id", s."name" AS "serviceName", d."status", d."createdAt"
           FROM "deployment" d JOIN "service" s ON s."id" = d."serviceId"
           ORDER BY d."createdAt" DESC LIMIT 8"#
    )
    .select_as::<RecentDeployment>()
    .await?;

    let instance_status = if agent_healthy { "operational" } else { "degraded" };
    let summary = format!("{instance_status}; {failed_jobs} failed jobs, {running_jobs} running jobs");

    Ok(finish(
        "/admin",
        json!({
            "instance_status": instance_status,
            "checked_at": laravel::time::Timestamp::now(),
            "node": { "status": node_status, "agent_healthy": agent_healthy },
            "operations": {
                "failed_jobs": failed_jobs,
                "running_jobs": running_jobs,
                "by_status": jobs.iter().map(|row| (row.status.clone(), row.count)).collect::<std::collections::BTreeMap<_, _>>(),
            },
            "recent_deployments": recent,
        }),
        summary,
        false,
        max_chars,
    ))
}

#[derive(laravel::db::FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecentDeployment {
    id: String,
    #[db(rename = "serviceName")]
    service_name: String,
    status: String,
    #[db(rename = "createdAt")]
    created_at: laravel::time::Timestamp,
}

/// Approximate token count for one tool definition, included in the context
/// budget so the model is not sent a request that cannot fit.
#[must_use]
pub fn definitions_tokens() -> usize {
    estimate(&definitions().to_string())
}
