use std::collections::HashMap;
use std::sync::OnceLock;

use regex::Regex;
use serde_json::{json, Map, Value};

use crate::tools::ToolOutcome;

/// Local implementations of the assistant's read-only tools. They run in this
/// process against PostgreSQL, so an answer never has to cross back into the
/// Node Control Plane. The Control Plane endpoint stays as a fallback for the
/// window where this build is newer than the deployment.
const MAX_OUTPUT_CHARS: usize = 12_000;

const TS: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

fn number(input: &Value, key: &str) -> Option<i64> {
    input.get(key).and_then(Value::as_i64)
}

fn text(input: &Value, key: &str) -> Option<String> {
    input
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn flag(input: &Value, key: &str) -> bool {
    input.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn clamp(value: Option<i64>, fallback: i64, max: i64) -> i64 {
    value.unwrap_or(fallback).clamp(1, max)
}

/* ----------------------------------------------------------------- shapes -- */

fn email_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b")
            .expect("email pattern")
    })
}

const SECRETS: &[&str] = &[
    r"\bsk-[A-Za-z0-9_-]{16,}\b",
    r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b",
    r"\bgithub_pat_[A-Za-z0-9_]{20,}\b",
    r"\bAKIA[0-9A-Z]{16}\b",
    r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b",
    r"\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{16,}",
    r"\b(?:postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?)://[^\s:@/]+:[^\s@/]+@",
    r#"\b(?:password|passwd|secret|api[_-]?key|token|authorization)\s*[:=]\s*["']?[^\s"',]{8,}"#,
];

fn secret_res() -> &'static Vec<Regex> {
    static RES: OnceLock<Vec<Regex>> = OnceLock::new();
    RES.get_or_init(|| {
        SECRETS
            .iter()
            .map(|pattern| Regex::new(&format!("(?i){pattern}")).expect("secret pattern"))
            .collect()
    })
}

fn redact_text(text: &str) -> String {
    let masked = email_re().replace_all(text, "$1***@$2").into_owned();
    let mut out = masked;
    for pattern in secret_res() {
        out = pattern
            .replace_all(&out, |caps: &regex::Captures<'_>| {
                let matched = caps.get(0).map(|m| m.as_str()).unwrap_or_default();
                if matched.to_ascii_lowercase().contains("[redacted") {
                    matched.to_string()
                } else {
                    "[redacted-secret]".to_string()
                }
            })
            .into_owned();
    }
    out
}

const DROPPED_KEYS: &[&str] = &[
    "password",
    "passwordhash",
    "secret",
    "apikey",
    "api_key",
    "accesstoken",
    "access_token",
    "refreshtoken",
    "refresh_token",
    "privatekey",
    "private_key",
    "sessiontoken",
    "session_token",
    "encryptedvalue",
];

fn redact_value(value: &Value, depth: usize) -> Value {
    if depth > 6 {
        return Value::String("[depth-limit]".to_string());
    }
    match value {
        Value::String(text) => Value::String(redact_text(text)),
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|item| redact_value(item, depth + 1))
                .collect(),
        ),
        Value::Object(entries) => {
            let mut out = Map::new();
            for (key, entry) in entries {
                if DROPPED_KEYS.contains(&key.to_ascii_lowercase().as_str()) {
                    out.insert(key.clone(), Value::String("[redacted]".to_string()));
                } else {
                    out.insert(key.clone(), redact_value(entry, depth + 1));
                }
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

fn shape(value: Value, max_chars: usize) -> (String, bool) {
    let text = serde_json::to_string(&redact_value(&value, 0)).unwrap_or_else(|_| "{}".to_string());
    let original = text.chars().count();
    if original <= max_chars {
        return (text, false);
    }
    let preview = crate::context::truncate(&text, max_chars.saturating_sub(400), "");
    let shown = preview.chars().count();
    // The model can only decide whether to re-query if it knows what it lost:
    // a bare "truncated" reads the same for one missing row and a whole log.
    // Tool results are compact JSON (one physical line), so characters are the
    // meaningful unit here; line counts are reported where plain text is cut.
    let wrapped = json!({
        "truncated": true,
        "originalCharacters": original,
        "shownCharacters": shown,
        "note": format!(
            "This result was {original} characters, over the {max_chars}-character budget; only the first {shown} characters are shown. Narrow the query (smaller limit or shorter time window) to see the rest."
        ),
        "preview": preview,
    });
    (
        serde_json::to_string(&wrapped).unwrap_or_else(|_| "{}".to_string()),
        true,
    )
}

/// Result budgets by tool class, as a fraction of the configured cap.
///
/// One cap cannot serve both ends: `infrastructure_health` is a single snapshot
/// (12.7k on this platform) that the model cannot narrow by re-running it, while
/// `search_build_logs` can always be re-run with a smaller window. Snapshots
/// therefore get 2× the base, detail and search results get 2/3, and compact
/// snapshots get 1/3. Values are fractions of `ASSISTANT_MAX_TOOL_RESULT_CHARS`,
/// so raising that variable still raises every class.
fn tool_budget(name: &str, base: usize) -> usize {
    let (numerator, denominator) = match name {
        "platform_overview" | "status_page" | "search_accounts" => (1, 3),
        "get_deployment"
        | "list_deployments"
        | "list_operations"
        | "list_error_groups"
        | "list_incidents"
        | "list_abuse_reports"
        | "list_scan_findings"
        | "search_build_logs" => (2, 3),
        "infrastructure_health" => (2, 1),
        _ => (1, 1),
    };
    base.saturating_mul(numerator) / denominator
}

fn finish(
    href: &str,
    data: Value,
    summary: String,
    extra_truncated: bool,
    max_chars: usize,
) -> ToolOutcome {
    let (content, shaped_truncated) = shape(data, max_chars);
    ToolOutcome {
        content,
        ok: true,
        summary: Some(crate::context::truncate(&summary, 160, "…")),
        href: Some(href.to_string()),
        error: None,
        truncated: shaped_truncated || extra_truncated,
        definitive: false,
    }
}

/// A call the tool refused: missing or unusable arguments, or a target that does
/// not exist. It is reported as a failure so the model can correct itself, and it
/// is definitive so the Control Plane fallback is not asked the same question.
fn reject(
    href: &str,
    data: Value,
    summary: String,
    extra_truncated: bool,
    max_chars: usize,
) -> ToolOutcome {
    let (content, shaped_truncated) = shape(data, max_chars);
    let summary = crate::context::truncate(&summary, 160, "…");
    ToolOutcome {
        content,
        ok: false,
        summary: Some(summary.clone()),
        href: Some(href.to_string()),
        error: Some(summary),
        truncated: shaped_truncated || extra_truncated,
        definitive: true,
    }
}

fn failed(message: String) -> ToolOutcome {
    ToolOutcome {
        content: json!({ "error": message }).to_string(),
        ok: false,
        summary: None,
        href: None,
        error: Some(message),
        truncated: false,
        definitive: false,
    }
}

/* ------------------------------------------------------------- deployments -- */

const DEPLOYMENT_SELECT: &str = r#"
  SELECT d."id",
         s."id" AS service_id, s."name" AS service_name,
         p."id" AS project_id, p."name" AS project_name,
         o."id" AS organization_id, o."name" AS organization_name,
         d."status", d."commitSha" AS commit_sha, d."imageRef" AS image_ref,
         d."errorMessage" AS error_message,
         to_char(d."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
         to_char(d."startedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at,
         to_char(d."finishedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS finished_at
  FROM "deployment" d
  JOIN "service" s ON s."id" = d."serviceId"
  JOIN "project" p ON p."id" = s."projectId"
  JOIN "organization" o ON o."id" = p."organizationId"
"#;

fn deployment_of(row: &tokio_postgres::Row, error_cap: Option<usize>) -> Value {
    let error: Option<String> = row.get("error_message");
    let error = error.map(|text| match error_cap {
        Some(cap) => crate::context::truncate(&text, cap, "…"),
        None => text,
    });
    json!({
        "id": row.get::<_, String>("id"),
        "serviceId": row.get::<_, String>("service_id"),
        "serviceName": row.get::<_, String>("service_name"),
        "projectId": row.get::<_, String>("project_id"),
        "projectName": row.get::<_, String>("project_name"),
        "organizationId": row.get::<_, String>("organization_id"),
        "organizationName": row.get::<_, String>("organization_name"),
        "status": row.get::<_, String>("status"),
        "commitSha": row.get::<_, Option<String>>("commit_sha"),
        "imageRef": row.get::<_, Option<String>>("image_ref"),
        "errorMessage": error,
        "createdAt": row.get::<_, String>("created_at"),
        "startedAt": row.get::<_, Option<String>>("started_at"),
        "finishedAt": row.get::<_, Option<String>>("finished_at"),
    })
}

async fn list_deployments(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let status = text(input, "status");
    let window = clamp(number(input, "windowMinutes"), 1440, 10_080) as i32;
    let limit = clamp(number(input, "limit"), 25, 50);

    let rows = db
        .query(
            &format!(
                r#"{DEPLOYMENT_SELECT}
                 WHERE ($1::text IS NULL OR d."status" = $1)
                   AND d."createdAt" >= now() - make_interval(mins => $2::int)
                 ORDER BY d."createdAt" DESC
                 LIMIT $3"#
            ),
            &[&status, &window, &limit],
        )
        .await?;
    let total = db
        .query_one(
            r#"SELECT count(*) AS "count"
               FROM "deployment" d
               WHERE ($1::text IS NULL OR d."status" = $1)
                 AND d."createdAt" >= now() - make_interval(mins => $2::int)"#,
            &[&status, &window],
        )
        .await?
        .get::<_, i64>("count");

    let items: Vec<Value> = rows
        .iter()
        .map(|row| deployment_of(row, Some(500)))
        .collect();
    let failed = items
        .iter()
        .filter(|item| item["status"] == "failed")
        .count();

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

async fn get_deployment(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let Some(id) = text(input, "deploymentId") else {
        return Ok(reject(
            "/admin/runs",
            json!({ "error": "invalid_tool_input", "issues": [{ "path": "deploymentId", "message": "Required" }] }),
            "Invalid input for get_deployment".to_string(),
            false,
            max_chars,
        ));
    };

    let rows = db
        .query(&format!(r#"{DEPLOYMENT_SELECT} WHERE d."id" = $1"#), &[&id])
        .await?;
    let Some(row) = rows.first() else {
        return Ok(reject(
            "/admin/runs",
            json!({ "error": "deployment_not_found", "deploymentId": id }),
            "Deployment not found".to_string(),
            false,
            max_chars,
        ));
    };

    let deployment = deployment_of(row, None);
    // A failed build can emit millions of lines. Count them in SQL and read only
    // the tail the tool actually shows, instead of materialising the whole log
    // in this process.
    let total: i64 = db
        .query_one(
            r#"SELECT count(*) FROM "build_log" WHERE "deploymentId" = $1"#,
            &[&id],
        )
        .await?
        .get(0);
    let tail: Vec<String> = db
        .query(
            r#"SELECT "message" FROM (
                   SELECT "message", "sequence" FROM "build_log"
                   WHERE "deploymentId" = $1
                   ORDER BY "sequence" DESC
                   LIMIT 120
               ) recent
               ORDER BY "sequence""#,
            &[&id],
        )
        .await?
        .iter()
        .map(|line| crate::context::truncate(&line.get::<_, String>("message"), 400, "…"))
        .collect();

    let summary = format!(
        "{} {}{}",
        deployment["serviceName"].as_str().unwrap_or("deployment"),
        deployment["status"].as_str().unwrap_or("unknown"),
        deployment["errorMessage"]
            .as_str()
            .map(|error| format!(": {}", crate::context::truncate(error, 120, "…")))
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

/* -------------------------------------------------------------- operations -- */

async fn list_operations(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let window = clamp(number(input, "windowMinutes"), 1440, 10_080) as i32;
    let limit = clamp(number(input, "limit"), 50, 50);

    let rows = db
        .query(
            r#"
  SELECT * FROM (
    SELECT
      d."id",
      'app_deployment' AS kind,
      'deploy ' || s."name" AS name,
      p."id" AS project_id,
      p."name" AS project_name,
      d."status",
      to_char(d."startedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at,
      to_char(d."finishedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS finished_at,
      GREATEST(0, (EXTRACT(EPOCH FROM (COALESCE(d."finishedAt", now()) - d."startedAt")) * 1000)::bigint) AS duration_ms,
      d."errorMessage" AS error,
      to_char(d."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
    FROM "deployment" d
    JOIN "service" s ON s."id" = d."serviceId"
    JOIN "project" p ON p."id" = s."projectId"
    WHERE d."createdAt" >= now() - make_interval(mins => $1::int)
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
      NULL::text AS project_id,
      NULL::text AS project_name,
      j."status",
      to_char(j."lockedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at,
      CASE
        WHEN j."status" IN ('succeeded', 'failed', 'cancelled')
          THEN to_char(j."updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      END AS finished_at,
      GREATEST(0, (EXTRACT(EPOCH FROM (
        CASE
          WHEN j."status" IN ('succeeded', 'failed', 'cancelled')
            THEN j."updatedAt" - COALESCE(j."lockedAt", j."createdAt")
          ELSE now() - COALESCE(j."lockedAt", j."createdAt")
        END
      )) * 1000)::bigint) AS duration_ms,
      j."lastError" AS error,
      to_char(j."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
    FROM "job" j
    WHERE j."createdAt" >= now() - make_interval(mins => $1::int)
  ) operations
  ORDER BY created_at DESC
  LIMIT $2"#,
            &[&window, &limit],
        )
        .await?;

    let items: Vec<Value> = rows
        .iter()
        .map(|row| {
            json!({
                "id": row.get::<_, String>("id"),
                "kind": row.get::<_, String>("kind"),
                "name": row.get::<_, String>("name"),
                "project_id": row.get::<_, Option<String>>("project_id"),
                "project_name": row.get::<_, Option<String>>("project_name"),
                "status": row.get::<_, String>("status"),
                "started_at": row.get::<_, Option<String>>("started_at"),
                "finished_at": row.get::<_, Option<String>>("finished_at"),
                "duration_ms": row.get::<_, i64>("duration_ms"),
                "error": row.get::<_, Option<String>>("error"),
                "created_at": row.get::<_, String>("created_at"),
            })
        })
        .collect();
    let failed = items
        .iter()
        .filter(|item| item["status"] == "failed")
        .count();

    Ok(finish(
        "/admin/runs",
        json!({ "items": items }),
        format!(
            "{} operations{}",
            items.len(),
            if failed > 0 {
                format!(", {failed} failed")
            } else {
                String::new()
            }
        ),
        false,
        max_chars,
    ))
}

/* ------------------------------------------------------------ error groups -- */

fn fingerprint_of(kind: &str, message: &str) -> String {
    static UUID: OnceLock<Regex> = OnceLock::new();
    static VERSION: OnceLock<Regex> = OnceLock::new();
    static SPACE: OnceLock<Regex> = OnceLock::new();
    let uuid = UUID.get_or_init(|| {
        Regex::new(r"(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
            .expect("uuid pattern")
    });
    let version = VERSION
        .get_or_init(|| Regex::new(r"\b\d+(\.\d+)+\b").expect("version pattern"));
    let space = SPACE.get_or_init(|| Regex::new(r"\s+").expect("space pattern"));

    let normalized = uuid.replace_all(message, "<id>");
    let normalized = version.replace_all(&normalized, "<version>");
    let normalized = space.replace_all(&normalized, " ").trim().to_string();
    format!(
        "{kind}:{}",
        crate::context::truncate(&normalized, 160, "")
    )
}

fn error_type_of(message: &str) -> String {
    static TY: OnceLock<Regex> = OnceLock::new();
    let re = TY.get_or_init(|| {
        Regex::new(r"^([A-Za-z][A-Za-z0-9_.]*(Error|Exception|Failure))\b").expect("type pattern")
    });
    re.captures(message)
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| "DeploymentError".to_string())
}

async fn list_error_groups(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let hours = clamp(number(input, "windowHours"), 24, 720) as i32;

    let rows = db
        .query(
            r#"
  SELECT * FROM (
    SELECT
      'deployment' AS kind,
      COALESCE(d."errorMessage", 'Deployment failed') AS message,
      to_char(min(COALESCE(d."startedAt", d."createdAt")) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS first_seen,
      to_char(max(COALESCE(d."finishedAt", d."startedAt", d."createdAt")) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_seen,
      count(*)::bigint AS "occurrence_count"
    FROM "deployment" d
    WHERE d."status" = 'failed'
      AND d."errorMessage" IS NOT NULL
      AND d."createdAt" >= now() - make_interval(hours => $1::int)
    GROUP BY COALESCE(d."errorMessage", 'Deployment failed')
    UNION ALL
    SELECT
      'job' AS kind,
      COALESCE(j."lastError", 'Job failed') AS message,
      to_char(min(j."createdAt") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS first_seen,
      to_char(max(j."updatedAt") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_seen,
      count(*)::bigint AS "occurrence_count"
    FROM "job" j
    WHERE j."status" = 'failed'
      AND j."lastError" IS NOT NULL
      AND j."createdAt" >= now() - make_interval(hours => $1::int)
    GROUP BY j."type", COALESCE(j."lastError", 'Job failed')
  ) failures
  ORDER BY last_seen DESC
  LIMIT 250"#,
            &[&hours],
        )
        .await?;

    struct Group {
        fingerprint: String,
        service: String,
        error_type: String,
        message: String,
        first_seen: String,
        last_seen: String,
        occurrence_count: i64,
    }

    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Group> = HashMap::new();
    for row in &rows {
        let kind: String = row.get("kind");
        let message: String = row.get("message");
        let first_seen: String = row.get("first_seen");
        let last_seen: String = row.get("last_seen");
        let count: i64 = row.get("occurrence_count");
        let fingerprint = fingerprint_of(&kind, &message);

        match groups.get_mut(&fingerprint) {
            Some(group) => {
                group.occurrence_count += count;
                if first_seen < group.first_seen {
                    group.first_seen = first_seen;
                }
                if last_seen > group.last_seen {
                    group.last_seen = last_seen;
                }
            }
            None => {
                order.push(fingerprint.clone());
                groups.insert(
                    fingerprint.clone(),
                    Group {
                        fingerprint,
                        service: if kind == "job" {
                            "worker".to_string()
                        } else {
                            "build".to_string()
                        },
                        error_type: error_type_of(&message),
                        message,
                        first_seen,
                        last_seen,
                        occurrence_count: count,
                    },
                );
            }
        }
    }

    let items: Vec<Value> = order
        .iter()
        .filter_map(|key| groups.get(key))
        .map(|group| {
            json!({
                "fingerprint": group.fingerprint,
                "service": group.service,
                "error_type": group.error_type,
                "message": group.message,
                "status": "open",
                "first_seen": group.first_seen,
                "last_seen": group.last_seen,
                "occurrence_count": group.occurrence_count,
            })
        })
        .collect();

    let total = items.len();
    let shown: Vec<Value> = items.into_iter().take(50).collect();

    Ok(finish(
        "/admin/errors",
        Value::Array(shown),
        format!("{total} error groups"),
        total > 50,
        max_chars,
    ))
}

/* --------------------------------------------------------------- incidents -- */

async fn list_incidents(
    db: &tokio_postgres::Client,
    input: &Value,
    admin_email: &str,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let limit = clamp(number(input, "limit"), 25, 50);

    let rows = db
        .query(
            r#"
      SELECT i."id",
             i."title",
             i."severity",
             i."status",
             i."services" AS services,
             to_char(i."startedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at,
             to_char(i."resolvedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS resolved_at,
             i."createdByAccountId" AS created_by_account_id,
             to_char(i."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             to_char(i."updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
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
             ), '[]'::jsonb) AS events
      FROM "admin_incident" i
      ORDER BY i."startedAt" DESC
      LIMIT $1"#,
            &[&limit],
        )
        .await?;

    let items: Vec<Value> = rows
        .iter()
        .map(|row| {
            json!({
                "id": row.get::<_, String>("id"),
                "title": row.get::<_, String>("title"),
                "severity": row.get::<_, String>("severity"),
                "status": row.get::<_, String>("status"),
                "services": row.get::<_, Value>("services"),
                "started_at": row.get::<_, String>("started_at"),
                "resolved_at": row.get::<_, Option<String>>("resolved_at"),
                "created_by_account_id": row.get::<_, Option<String>>("created_by_account_id"),
                "events": row.get::<_, Value>("events"),
                "created_at": row.get::<_, String>("created_at"),
                "updated_at": row.get::<_, String>("updated_at"),
                "admin_email": admin_email,
            })
        })
        .collect();
    let open = items
        .iter()
        .filter(|item| item["status"] != "resolved")
        .count();

    Ok(finish(
        "/admin/incidents",
        Value::Array(items),
        format!("{} incidents, {open} unresolved", rows.len()),
        false,
        max_chars,
    ))
}

/* ------------------------------------------------------------------- abuse -- */

async fn list_abuse_reports(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let status = text(input, "status");
    let limit = clamp(number(input, "limit"), 25, 50) as usize;

    let rows = db
        .query(
            r#"
    SELECT "id", "targetUrl", "category", "description", "status",
           to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
           to_char("updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
    FROM "abuse_report"
    WHERE ($1::text IS NULL OR "status" = $1)
    ORDER BY "createdAt" DESC
    LIMIT 500"#,
            &[&status],
        )
        .await?;

    let open = rows
        .iter()
        .filter(|row| row.get::<_, String>("status") == "new")
        .count();
    let items: Vec<Value> = rows
        .iter()
        .take(limit)
        .map(|row| {
            json!({
                "id": row.get::<_, String>("id"),
                "targetUrl": row.get::<_, String>("targetUrl"),
                "category": row.get::<_, String>("category"),
                "description": crate::context::truncate(
                    &row.get::<_, Option<String>>("description").unwrap_or_default(),
                    600,
                    "…",
                ),
                "reporterEmail": null,
                "status": row.get::<_, String>("status"),
                "createdAt": row.get::<_, String>("created_at"),
                "updatedAt": row.get::<_, String>("updated_at"),
            })
        })
        .collect();

    Ok(finish(
        "/admin/abuse-reports",
        Value::Array(items),
        format!("{} reports, {open} new", rows.len()),
        rows.len() > limit,
        max_chars,
    ))
}

/* ---------------------------------------------------------------- findings -- */

async fn list_scan_findings(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let urgent_only = flag(input, "urgentOnly");
    let limit = clamp(number(input, "limit"), 25, 50);

    let rows = db
        .query(
            r#"
     SELECT f."id", f."deploymentId", f."scanner", f."severity", f."title",
            f."details", f."urgent",
            to_char(f."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
            o."id" AS organizationId, o."name" AS organizationName,
            p."id" AS projectId, p."name" AS projectName,
            s."id" AS serviceId, s."name" AS serviceName,
            d."commitSha", d."imageRef"
     FROM "scan_finding" f
     JOIN "deployment" d ON d."id" = f."deploymentId"
     JOIN "service" s ON s."id" = d."serviceId"
     JOIN "project" p ON p."id" = s."projectId"
     JOIN "organization" o ON o."id" = p."organizationId"
     WHERE (NOT $1::boolean OR f."urgent")
     ORDER BY f."urgent" DESC, f."createdAt" DESC
     LIMIT $2"#,
            &[&urgent_only, &limit],
        )
        .await?;
    let counts = db
        .query_one(
            r#"SELECT count(*)::bigint AS total,
                      count(*) FILTER (WHERE "urgent")::bigint AS urgent
               FROM "scan_finding""#,
            &[],
        )
        .await?;
    let total: i64 = counts.get("total");
    let urgent: i64 = counts.get("urgent");

    let findings: Vec<Value> = rows
        .iter()
        .map(|row| {
            let details = serde_json::to_string(&redact_value(
                &row.get::<_, Value>("details"),
                0,
            ))
            .unwrap_or_default();
            json!({
                "id": row.get::<_, String>("id"),
                "deploymentId": row.get::<_, String>("deploymentId"),
                "scanner": row.get::<_, String>("scanner"),
                "severity": row.get::<_, String>("severity"),
                "title": row.get::<_, String>("title"),
                "details": crate::context::truncate(&details, 600, "…"),
                "urgent": row.get::<_, bool>("urgent"),
                "createdAt": row.get::<_, String>("created_at"),
                "organizationId": row.get::<_, String>("organizationId"),
                "organizationName": row.get::<_, String>("organizationName"),
                "projectId": row.get::<_, String>("projectId"),
                "projectName": row.get::<_, String>("projectName"),
                "serviceId": row.get::<_, String>("serviceId"),
                "serviceName": row.get::<_, String>("serviceName"),
                "commitSha": row.get::<_, Option<String>>("commitSha"),
                "imageRef": row.get::<_, Option<String>>("imageRef"),
            })
        })
        .collect();

    Ok(finish(
        "/admin/findings",
        json!({ "urgent": urgent, "total": total, "findings": findings }),
        format!("{} findings, {urgent} urgent", findings.len()),
        total > findings.len() as i64,
        max_chars,
    ))
}

/* ---------------------------------------------------------------- accounts -- */

fn escape_like(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for character in value.chars() {
        if character == '\\' || character == '%' || character == '_' {
            out.push('\\');
        }
        out.push(character);
    }
    out
}

async fn search_accounts(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let Some(query) = text(input, "query") else {
        return Ok(reject(
            "/admin/users",
            json!({ "error": "invalid_tool_input", "issues": [{ "path": "query", "message": "Required" }] }),
            "Invalid input for search_accounts".to_string(),
            false,
            max_chars,
        ));
    };
    let limit = clamp(number(input, "limit"), 10, 20);
    let pattern = format!("%{}%", escape_like(&query));

    let rows = db
        .query(
            r#"SELECT "id", "email", "name", "emailVerified" AS email_verified,
                      to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
               FROM "user"
               WHERE "email" ILIKE $1 ESCAPE '\' OR "name" ILIKE $1 ESCAPE '\'
               ORDER BY "createdAt" DESC
               LIMIT $2"#,
            &[&pattern, &limit],
        )
        .await?;

    let items: Vec<Value> = rows
        .iter()
        .map(|row| {
            json!({
                "id": row.get::<_, String>("id"),
                "email": row.get::<_, String>("email"),
                "name": row.get::<_, Option<String>>("name"),
                "emailVerified": row.get::<_, bool>("email_verified"),
                "createdAt": row.get::<_, String>("created_at"),
            })
        })
        .collect();

    Ok(finish(
        "/admin/users",
        Value::Array(items.clone()),
        format!("{} accounts matched \"{query}\"", items.len()),
        false,
        max_chars,
    ))
}

/* ------------------------------------------------------------ infra health -- */

fn sample_history<T: Clone>(history: &[T], max: usize) -> Vec<T> {
    if history.len() <= max {
        return history.to_vec();
    }
    let step = (history.len() as f64 / max as f64).ceil() as usize;
    let filtered: Vec<T> = history
        .iter()
        .enumerate()
        .filter(|(index, _)| index % step == 0)
        .map(|(_, item)| item.clone())
        .collect();
    let start = filtered.len().saturating_sub(max);
    filtered[start..].to_vec()
}

async fn infrastructure_health(
    db: &tokio_postgres::Client,
    redis_url: Option<&str>,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let minutes = clamp(number(input, "windowMinutes"), 180, 1440) as i32;

    let host_rows = db
        .query(
            r#"SELECT to_char(m."capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                      m."cpuPercent"::float8 AS cpu_percent,
                      m."memoryUsedMb"::float8 AS memory_used,
                      m."memoryTotalMb"::float8 AS memory_total,
                      m."storageUsedMb"::float8 AS disk_used,
                      m."storageTotalMb"::float8 AS disk_total
               FROM "node_host_metric" m
               WHERE m."nodeId" = (SELECT "id" FROM "node" ORDER BY "createdAt" LIMIT 1)
                 AND m."capturedAt" >= now() - make_interval(mins => $1::int)
               ORDER BY m."capturedAt" ASC"#,
            &[&minutes],
        )
        .await?;

    let host: Vec<Value> = host_rows
        .iter()
        .map(|row| {
            let mib = |value: f64| (value * 1024.0 * 1024.0).round() as i64;
            json!({
                "timestamp": row.get::<_, String>("timestamp"),
                "cpu_percent": row.get::<_, f64>("cpu_percent"),
                "memory_used_bytes": mib(row.get::<_, f64>("memory_used")),
                "memory_total_bytes": mib(row.get::<_, f64>("memory_total")),
                "disk_used_bytes": mib(row.get::<_, f64>("disk_used")),
                "disk_total_bytes": mib(row.get::<_, f64>("disk_total")),
                "network_rx_bytes_per_sec": 0,
                "network_tx_bytes_per_sec": 0,
            })
        })
        .collect();

    let db_rows = db
        .query(
            r#"SELECT to_char("capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                      "connections"::bigint AS connections,
                      "maxConnections"::bigint AS max_connections,
                      "activeQueries"::bigint AS active_queries,
                      "cacheHitRatioKnown" AS cache_hit_ratio_known,
                      COALESCE("cacheHitRatioPercent", 0)::float8 AS cache_hit_ratio_percent,
                      COALESCE("transactionsPerSec", 0)::float8 AS transactions_per_sec,
                      COALESCE("queryLatencyMs", 0)::float8 AS query_latency_ms,
                      "replicationStandbys"::bigint AS replication_standbys,
                      COALESCE("databaseSizeBytes", 0)::float8 AS database_size_bytes,
                      COALESCE("uptimeSeconds", 0)::float8 AS uptime_seconds
               FROM "admin_db_metric"
               WHERE "capturedAt" >= now() - make_interval(mins => $1::int)
               ORDER BY "capturedAt" ASC"#,
            &[&minutes],
        )
        .await?;
    let database: Vec<Value> = db_rows
        .iter()
        .map(|row| {
            json!({
                "timestamp": row.get::<_, String>("timestamp"),
                "connections": row.get::<_, i64>("connections"),
                "max_connections": row.get::<_, i64>("max_connections"),
                "active_queries": row.get::<_, i64>("active_queries"),
                "cache_hit_ratio_known": row.get::<_, bool>("cache_hit_ratio_known"),
                "cache_hit_ratio_percent": row.get::<_, f64>("cache_hit_ratio_percent"),
                "transactions_per_sec": row.get::<_, f64>("transactions_per_sec"),
                "query_latency_ms": row.get::<_, f64>("query_latency_ms"),
                "replication_standbys": row.get::<_, i64>("replication_standbys"),
                "database_size_bytes": row.get::<_, f64>("database_size_bytes"),
                "uptime_seconds": row.get::<_, f64>("uptime_seconds"),
            })
        })
        .collect();

    let redis: Vec<Value> = if redis_url.is_some() {
        db.query(
            r#"SELECT to_char("capturedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                      "connections"::bigint AS connections,
                      "maxClients"::bigint AS max_clients,
                      COALESCE("opsPerSec", 0)::float8 AS ops_per_sec,
                      "hitRateKnown" AS hit_rate_known,
                      COALESCE("hitRatePercent", 0)::float8 AS hit_rate_percent,
                      COALESCE("memoryUsedBytes", 0)::float8 AS memory_used_bytes,
                      COALESCE("memoryMaxBytes", 0)::float8 AS memory_max_bytes,
                      "keys"::bigint AS keys,
                      COALESCE("uptimeSeconds", 0)::float8 AS uptime_seconds
               FROM "admin_redis_metric"
               WHERE "capturedAt" >= now() - make_interval(mins => $1::int)
               ORDER BY "capturedAt" ASC"#,
            &[&minutes],
        )
        .await?
        .iter()
        .map(|row| {
            json!({
                "timestamp": row.get::<_, String>("timestamp"),
                "connections": row.get::<_, i64>("connections"),
                "max_clients": row.get::<_, i64>("max_clients"),
                "ops_per_sec": row.get::<_, f64>("ops_per_sec"),
                "hit_rate_known": row.get::<_, bool>("hit_rate_known"),
                "hit_rate_percent": row.get::<_, f64>("hit_rate_percent"),
                "memory_used_bytes": row.get::<_, f64>("memory_used_bytes"),
                "memory_max_bytes": row.get::<_, f64>("memory_max_bytes"),
                "keys": row.get::<_, i64>("keys"),
                "uptime_seconds": row.get::<_, f64>("uptime_seconds"),
            })
        })
        .collect()
    } else {
        Vec::new()
    };

    let server_version = db
        .query_one("SELECT version() AS version", &[])
        .await
        .map(|row| row.get::<_, String>("version"))
        .unwrap_or_default();
    let db_reachable = !server_version.is_empty();

    let host_current = host.last().cloned();
    let db_current = database.last().cloned();
    let redis_current = redis.last().cloned();
    let summary = format!(
        "host {}, db {}, redis {}",
        host_current
            .as_ref()
            .and_then(|sample| sample["cpu_percent"].as_f64())
            .map(|cpu| format!("{cpu:.0}% CPU"))
            .unwrap_or_else(|| "no samples".to_string()),
        if db_reachable { "reachable" } else { "unreachable" },
        if redis.is_empty() {
            "unreachable"
        } else {
            "reachable"
        },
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
                "reachable": db_reachable,
            },
            "redis": {
                "current": redis_current,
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

/* ------------------------------------------------------------- status page -- */

async fn status_page(
    db: &tokio_postgres::Client,
    redis_url: Option<&str>,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let node = db
        .query_opt(
            r#"SELECT n."status" AS node_status,
                      EXTRACT(EPOCH FROM (now() - n."lastSeenAt"))::bigint AS node_age_seconds
               FROM "node" n
               ORDER BY n."createdAt"
               LIMIT 1"#,
            &[],
        )
        .await?;
    let node_status: Option<String> = node.as_ref().map(|row| row.get("node_status"));
    let node_age: Option<i64> = node.as_ref().and_then(|row| row.get("node_age_seconds"));
    let agent_healthy = node_status.as_deref() == Some("healthy")
        && node_age.map(|seconds| seconds <= 120).unwrap_or(false);

    let incidents = db
        .query(
            r#"SELECT "title" FROM "admin_incident"
               WHERE "status" <> 'resolved'
               ORDER BY "startedAt" DESC
               LIMIT 20"#,
            &[],
        )
        .await?;
    let published: Vec<String> = incidents
        .iter()
        .map(|row| row.get::<_, String>("title"))
        .collect();

    let redis_ok = crate::tools::redis_reachable(redis_url).await;
    let updated_at = db
        .query_one(
            r#"SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at"#,
            &[],
        )
        .await
        .map(|row| row.get::<_, String>("updated_at"))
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
            "published_incidents": published,
        }),
        format!(
            "{} components, {} published incidents",
            components.as_array().map(Vec::len).unwrap_or(0),
            published.len()
        ),
        false,
        max_chars,
    ))
}

/* -------------------------------------------------------------- build logs -- */

fn normalize_log_level(message: &str) -> &'static str {
    static ERROR: OnceLock<Regex> = OnceLock::new();
    static WARN: OnceLock<Regex> = OnceLock::new();
    static DEBUG: OnceLock<Regex> = OnceLock::new();
    let error = ERROR.get_or_init(|| Regex::new(r"(?i)\berror\b|\bfatal\b").expect("error level"));
    let warn = WARN.get_or_init(|| Regex::new(r"(?i)\bwarn(ing)?\b").expect("warn level"));
    let debug = DEBUG.get_or_init(|| Regex::new(r"(?i)\bdebug\b").expect("debug level"));
    if error.is_match(message) {
        "ERROR"
    } else if warn.is_match(message) {
        "WARN"
    } else if debug.is_match(message) {
        "DEBUG"
    } else {
        "INFO"
    }
}

async fn search_build_logs(
    db: &tokio_postgres::Client,
    input: &Value,
    max_chars: usize,
) -> Result<ToolOutcome, tokio_postgres::Error> {
    let Some(search) = text(input, "search") else {
        return Ok(reject(
            "/admin/logs",
            json!({ "error": "invalid_tool_input", "issues": [{ "path": "search", "message": "Required" }] }),
            "Invalid input for search_build_logs".to_string(),
            false,
            max_chars,
        ));
    };
    let hours = clamp(number(input, "windowHours"), 24, 720) as i32;
    let limit = clamp(number(input, "limit"), 50, 100);
    let pattern = format!("%{}%", escape_like(&search));

    let rows = db
        .query(
            r#"SELECT to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
                      "message"
               FROM "build_log"
               WHERE "createdAt" >= now() - make_interval(hours => $1::int)
                 AND "message" ILIKE $2 ESCAPE '\'
               ORDER BY "createdAt" DESC
               LIMIT $3"#,
            &[&hours, &pattern, &limit],
        )
        .await?;

    let items: Vec<Value> = rows
        .iter()
        .map(|row| {
            let message: String = row.get("message");
            json!({
                "timestamp": row.get::<_, String>("timestamp"),
                "level": normalize_log_level(&message),
                "service": "build",
                "message": crate::context::truncate(&message, 400, "…"),
            })
        })
        .collect();

    Ok(finish(
        "/admin/logs",
        Value::Array(items),
        format!("{} log lines matched \"{search}\"", rows.len()),
        false,
        max_chars,
    ))
}

/* ----------------------------------------------------------------- dispatch -- */

/// Runs a tool inside this process. `None` means this build has no local
/// implementation, so the caller keeps using the signed Control Plane endpoint.
pub async fn execute(
    db: &tokio_postgres::Client,
    redis_url: Option<&str>,
    max_chars: usize,
    name: &str,
    input: &Value,
    admin_user_id: &str,
) -> Option<ToolOutcome> {
    let max_chars = tool_budget(name, max_chars);
    let outcome = match name {
        "platform_overview" => {
            Ok(crate::tools::platform_overview(db, redis_url, max_chars).await)
        }
        "list_deployments" => list_deployments(db, input, max_chars).await,
        "get_deployment" => get_deployment(db, input, max_chars).await,
        "list_operations" => list_operations(db, input, max_chars).await,
        "list_error_groups" => list_error_groups(db, input, max_chars).await,
        "list_incidents" => {
            // The forge payload echoes the acting admin's email. It comes from
            // the same row Better Auth authenticated, never from the request.
            let admin_id = admin_user_id.to_string();
            let admin_email = db
                .query_opt(r#"SELECT "email" FROM "user" WHERE "id" = $1"#, &[&admin_id])
                .await
                .ok()
                .flatten()
                .map(|row| row.get::<_, String>("email"))
                .unwrap_or_default();
            list_incidents(db, input, &admin_email, max_chars).await
        }
        "list_abuse_reports" => list_abuse_reports(db, input, max_chars).await,
        "list_scan_findings" => list_scan_findings(db, input, max_chars).await,
        "search_accounts" => search_accounts(db, input, max_chars).await,
        "infrastructure_health" => infrastructure_health(db, redis_url, input, max_chars).await,
        "status_page" => status_page(db, redis_url, max_chars).await,
        "search_build_logs" => search_build_logs(db, input, max_chars).await,
        _ => return None,
    };

    Some(match outcome {
        Ok(outcome) => outcome,
        Err(error) => failed(format!("{name} could not read the data right now: {error}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_emails_and_secrets_but_keeps_structure() {
        let value = json!({
            "email": "admin@example.com",
            "key": "sk-abcdefghijklmnopqrstuvwxyz",
            "password": "hunter2",
            "nested": ["reach me at a@b.co"],
        });
        let redacted = redact_value(&value, 0);
        assert_eq!(redacted["email"], "a***@example.com");
        assert_eq!(redacted["password"], "[redacted]");
        assert_eq!(redacted["key"], "[redacted-secret]");
        assert_eq!(redacted["nested"][0], "reach me at a***@b.co");
    }

    #[test]
    fn fingerprints_replace_ids_and_versions() {
        assert_eq!(
            fingerprint_of(
                "deployment",
                "build 123e4567-e89b-12d3-a456-426614174000 failed at 1.2.3"
            ),
            "deployment:build <id> failed at <version>"
        );
    }

    #[test]
    fn derives_error_type_and_log_level() {
        assert_eq!(error_type_of("BuildError: boom"), "BuildError");
        assert_eq!(error_type_of("nothing useful"), "DeploymentError");
        assert_eq!(normalize_log_level("fatal: boom"), "ERROR");
        assert_eq!(normalize_log_level("a warning"), "WARN");
        assert_eq!(normalize_log_level("starting"), "INFO");
    }

    #[test]
    fn samples_history_to_a_bounded_length() {
        let history: Vec<i64> = (0..100).collect();
        // Mirrors the Control Plane: keep every ceil(n/max)-th sample, so a
        // 100-point history becomes 20 points rather than being padded to 24.
        let sampled = sample_history(&history, 24);
        assert_eq!(sampled.len(), 20);
        assert_eq!(sampled.last(), Some(&95));
    }

    #[test]
    fn escapes_like_wildcards() {
        assert_eq!(escape_like("a_b%c\\d"), "a\\_b\\%c\\\\d");
    }

    #[test]
    fn truncation_note_reports_what_was_lost() {
        let value = json!({
            "rows": (0..500)
                .map(|index| format!("row {index} padding padding"))
                .collect::<Vec<_>>(),
        });
        let (content, truncated) = shape(value, 2_000);

        assert!(truncated);
        let parsed: Value = serde_json::from_str(&content).expect("the preview must stay valid JSON");
        assert_eq!(parsed["truncated"], true);
        let original = parsed["originalCharacters"].as_u64().expect("original size");
        assert!(original > 2_000);
        assert!(parsed["shownCharacters"].as_u64().expect("shown size") > 0);
        let note = parsed["note"].as_str().expect("note");
        assert!(note.contains(&original.to_string()));
        assert!(note.contains("only the first"));
    }

    #[test]
    fn result_budget_follows_the_tool_class() {
        assert_eq!(tool_budget("platform_overview", 12_000), 4_000);
        assert_eq!(tool_budget("get_deployment", 12_000), 8_000);
        assert_eq!(tool_budget("infrastructure_health", 12_000), 24_000);
        assert_eq!(tool_budget("some_new_tool", 12_000), 12_000);
    }

    #[test]
    fn rejections_are_failures_that_do_not_fall_back() {
        let outcome = reject(
            "/admin/runs",
            json!({ "error": "invalid_tool_input" }),
            "Invalid input for get_deployment".to_string(),
            false,
            12_000,
        );
        assert!(!outcome.ok);
        assert!(outcome.definitive);
        assert_eq!(
            outcome.error.as_deref(),
            Some("Invalid input for get_deployment")
        );
    }

    /// Every SQL statement here was ported from the Node projections, and a
    /// column that changed type would only show up at runtime. Pointing this at
    /// a real database (CI has one) proves each query parses and maps.
    #[tokio::test]
    #[ignore = "needs PostgreSQL via DATABASE_URL"]
    async fn every_tool_reads_a_real_database() {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
        let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
            .await
            .expect("connect");
        tokio::spawn(connection);
        let redis = std::env::var("REDIS_URL").ok();

        let cases = [
            ("platform_overview", json!({})),
            ("list_deployments", json!({})),
            ("list_operations", json!({})),
            ("list_error_groups", json!({})),
            ("list_incidents", json!({ "limit": 5 })),
            ("list_abuse_reports", json!({})),
            ("list_scan_findings", json!({})),
            ("search_accounts", json!({ "query": "a" })),
            ("infrastructure_health", json!({})),
            ("status_page", json!({})),
            ("search_build_logs", json!({ "search": "a" })),
        ];

        for (name, input) in cases {
            let outcome = execute(
                &client,
                redis.as_deref(),
                MAX_OUTPUT_CHARS,
                name,
                &input,
                "",
            )
            .await
            .unwrap_or_else(|| panic!("{name} has no local implementation"));
            assert!(outcome.ok, "{name} failed: {:?}", outcome.error);
            assert!(!outcome.content.is_empty(), "{name} returned nothing");
            println!("{name}: {}", outcome.summary.unwrap_or_default());
        }
    }

}
