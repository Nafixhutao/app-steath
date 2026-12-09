use laravel::db;
use serde_json::Value;

/// How many attempts a Job gets before it is failed instead of retried.
pub const MAX_ATTEMPTS: i32 = 3;

/// One claimed `job` row. A Job is a durable instruction some worker picks up
/// later; the queue owns every transition so producers only name a type and a
/// payload.
#[derive(Clone, Debug, laravel::db::FromRow)]
pub struct Job {
    pub id: String,
    #[db(rename = "type")]
    pub kind: String,
    pub payload: Value,
    pub status: String,
    pub attempts: i32,
}

/// Inserts one queued Job. Inside a transaction the insert joins it, so a Job
/// can never point at a row that never landed.
pub async fn enqueue(kind: &str, payload: &Value) -> laravel::Result<String> {
    #[derive(laravel::db::FromRow)]
    struct Inserted {
        id: String,
    }

    let payload = payload.to_string();

    let job = db::query!(
        r#"INSERT INTO "job" ("id", "type", "payload")
           VALUES (gen_random_uuid()::text, {kind}, {payload}::jsonb)
           RETURNING "id""#
    )
    .insert_returning_as::<Inserted>()
    .await?
    .ok_or_else(|| laravel::Error::msg("The Job was not saved."))?;

    Ok(job.id)
}

/// Claims the next queued Job. `FOR UPDATE SKIP LOCKED` plus the single-worker
/// design keeps Build concurrency at one per node: a second worker finds
/// nothing claimable instead of waiting on a row lock.
pub async fn claim() -> laravel::Result<Option<Job>> {
    db::query!(
        r#"WITH next AS (
             SELECT "id" FROM "job"
             WHERE "status" = 'queued' AND "runAt" <= now()
             ORDER BY "createdAt"
             FOR UPDATE SKIP LOCKED
             LIMIT 1
           )
           UPDATE "job" j
           SET "status" = 'running', "lockedAt" = now(), "attempts" = j."attempts" + 1
           FROM next
           WHERE j."id" = next."id"
           RETURNING j."id", j."type", j."payload", j."status", j."attempts""#
    )
    .update_returning_as::<Job>()
    .await
}

/// Marks a Job finished. `failed` is terminal; transient errors go through
/// [`fail`] so they can be retried.
pub async fn complete(id: &str, outcome: &str) -> laravel::Result<()> {
    db::query!(r#"UPDATE "job" SET "status" = {outcome}, "lockedAt" = NULL WHERE "id" = {id}"#)
        .update()
        .await?;

    Ok(())
}

/// Re-queues a Job with backoff, or fails it once it used its attempts. The
/// returned row lets the caller close out its own domain row on a terminal
/// failure.
pub async fn fail(id: &str, error: &str) -> laravel::Result<Option<Job>> {
    db::query!(
        r#"UPDATE "job"
           SET "status" = CASE WHEN "attempts" >= {MAX_ATTEMPTS} THEN 'failed' ELSE 'queued' END,
               "lastError" = {error},
               "runAt" = now() + make_interval(secs => "attempts" * 5),
               "lockedAt" = NULL
           WHERE "id" = {id}
           RETURNING "id", "type", "payload", "status", "attempts""#
    )
    .update_returning_as::<Job>()
    .await
}

/// Puts back Jobs a dead worker was holding. With one worker every `running`
/// Job belongs to a process that no longer exists, so nothing would release it.
pub async fn requeue_stale() -> laravel::Result<Vec<Job>> {
    let stale = db::query!(
        r#"SELECT "id", "type", "payload", "status", "attempts"
           FROM "job" WHERE "status" = 'running'"#
    )
    .select_as::<Job>()
    .await?;

    let mut exhausted = Vec::new();

    for job in stale {
        if job.attempts >= MAX_ATTEMPTS {
            complete(&job.id, "failed").await?;
            exhausted.push(job);
        } else {
            let id = job.id;
            db::query!(r#"UPDATE "job" SET "status" = 'queued', "lockedAt" = NULL WHERE "id" = {id}"#)
                .update()
                .await?;
        }
    }

    Ok(exhausted)
}
