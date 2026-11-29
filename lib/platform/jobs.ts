import { pool, type Queryable } from "./db.ts";

/**
 * The Job queue. A Job is a row in `job` that some worker claims later; this
 * module owns every transition on that row so a producer never has to know how
 * a Job is shaped or how a retry is counted. Deployment, Backup, Restore, and
 * Scan each only name their type and payload.
 *
 * The queue deliberately knows nothing about those domains: a Job that runs out
 * of attempts is marked `failed` here, and the caller that understands the
 * payload decides what that terminal state means for its own rows.
 */

/** How many attempts a Job gets before it is failed instead of retried. */
export const MAX_JOB_ATTEMPTS = 3;

export type JobRow = {
  id: string;
  type: string;
  payload: {
    deploymentId?: string;
    serviceId?: string;
    backupId?: string;
    restoreId?: string;
  };
  attempts: number;
};

export type JobOutcome = "succeeded" | "failed" | "cancelled";

/**
 * Inserts one queued Job. Pass the transaction client when the Job must commit
 * with the row it belongs to, so no Job can point at a row that never landed.
 */
export async function enqueueJob(
  input: { type: string; payload: JobRow["payload"] },
  query: Queryable = pool,
): Promise<string> {
  const result = await query.query<{ id: string }>(
    `INSERT INTO "job" ("id", "type", "payload")
     VALUES (gen_random_uuid()::text, $1, $2::jsonb)
     RETURNING "id"`,
    [input.type, JSON.stringify(input.payload)],
  );

  return result.rows[0].id;
}

/**
 * Inserts a Job only while no Job with the same `key`/`value` pair is queued or
 * running. Used when a pass may run often and a duplicate Job would only
 * repeat work already in flight.
 */
export async function enqueueJobOnce(
  input: { type: string; payload: JobRow["payload"]; key: string; value: string },
  query: Queryable = pool,
): Promise<boolean> {
  const result = await query.query(
    `INSERT INTO "job" ("id", "type", "payload")
     SELECT gen_random_uuid()::text, $1, $2::jsonb
     WHERE NOT EXISTS (
       SELECT 1 FROM "job"
       WHERE "type" = $1 AND "payload"->>$3 = $4
         AND "status" IN ('queued', 'running')
     )`,
    [input.type, JSON.stringify(input.payload), input.key, input.value],
  );

  return (result.rowCount ?? 0) > 0;
}

/**
 * Claims the next queued Job of one of the given types. `FOR UPDATE SKIP
 * LOCKED` plus the single-worker design gives the spec's Build concurrency of
 * one per node: the second worker finds nothing claimable instead of waiting on
 * a row lock.
 */
export async function claimJob(types: string[]): Promise<JobRow | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const job = await client.query<JobRow>(
      `SELECT "id", "type", "payload", "attempts" FROM "job"
       WHERE "status" = 'queued' AND "type" = ANY($1::text[]) AND "runAt" <= now()
       ORDER BY "createdAt"
       FOR UPDATE SKIP LOCKED
       LIMIT 1`,
      [types],
    );

    const row = job.rows[0];
    if (!row) {
      await client.query("COMMIT");
      return null;
    }

    await client.query(
      `UPDATE "job" SET "status" = 'running', "lockedAt" = now(), "attempts" = "attempts" + 1
       WHERE "id" = $1`,
      [row.id],
    );

    await client.query("COMMIT");
    return { ...row, attempts: row.attempts + 1 };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Marks a Job finished. `succeeded` means the work completed; `failed` is a
 * terminal failure that must not be retried. Transient errors use `failJob`,
 * which re-queues the Job with backoff instead.
 */
export async function completeJob(jobId: string, outcome: JobOutcome = "succeeded"): Promise<void> {
  await pool.query('UPDATE "job" SET "status" = $2, "lockedAt" = NULL WHERE "id" = $1', [
    jobId,
    outcome,
  ]);
}

/** The Job row after a failure was recorded, so the caller can react to it. */
export type FailedJob = {
  id: string;
  type: string;
  status: "queued" | "failed";
  payload: JobRow["payload"];
};

/**
 * Re-queues a Job that failed for a transient reason, or marks it failed once it
 * ran out of attempts. A `runAt` in the future backs the retry off. The returned
 * row is the caller's chance to close out its own domain row on a terminal
 * failure.
 */
export async function failJob(jobId: string, error: string): Promise<FailedJob | null> {
  const result = await pool.query<FailedJob>(
    `UPDATE "job"
     SET "status" = CASE WHEN "attempts" >= $2 THEN 'failed' ELSE 'queued' END,
         "lastError" = $3,
         "runAt" = now() + make_interval(secs => "attempts" * 5),
         "lockedAt" = NULL
     WHERE "id" = $1
     RETURNING "id", "type", "status", "payload"`,
    [jobId, MAX_JOB_ATTEMPTS, error],
  );

  return result.rows[0] ?? null;
}

/**
 * Puts back the Jobs a worker was holding when it died. This runs at worker
 * start, and there is only ever one worker, so every `running` Job belongs to a
 * process that no longer exists: nothing would ever release it.
 *
 * A Job that already spent its retry budget is failed instead of re-queued, so a
 * Job that keeps killing its worker cannot loop. Those rows are returned to the
 * caller, which owns whatever domain row the payload points at.
 */
export async function recoverStaleJobs(): Promise<{
  requeued: number;
  failed: number;
  exhausted: JobRow[];
}> {
  const stale = await pool.query<JobRow>(
    'SELECT "id", "type", "payload", "attempts" FROM "job" WHERE "status" = \'running\'',
  );

  let requeued = 0;
  const exhausted: JobRow[] = [];

  for (const job of stale.rows) {
    if (job.attempts >= MAX_JOB_ATTEMPTS) {
      await completeJob(job.id, "failed");
      exhausted.push(job);
      continue;
    }

    // `runAt` stays in the past, so the Job is claimable on the next poll.
    await pool.query('UPDATE "job" SET "status" = \'queued\', "lockedAt" = NULL WHERE "id" = $1', [
      job.id,
    ]);
    requeued += 1;
  }

  return { requeued, failed: exhausted.length, exhausted };
}
