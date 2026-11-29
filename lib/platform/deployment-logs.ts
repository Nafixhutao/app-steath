import { pool } from "./db.ts";
import { QUOTAS } from "./quota-limits.ts";

/**
 * Build log storage. Logs belong to a Deployment but have their own retention
 * and write pattern (append-only, batched), so they live beside the Deployment
 * module rather than inside it.
 */

/**
 * How long Build and runtime logs are kept. The spec fixes this at seven days:
 * long enough to investigate a fresh problem, short enough that the disk does
 * not fill up.
 */
export const LOG_RETENTION_DAYS = QUOTAS.logRetentionDays;

/**
 * Appends Build log lines. The sequence continues from the highest stored value
 * so a resumed stream never collides with an earlier line.
 */
export async function appendBuildLog(deploymentId: string, messages: string[]): Promise<void> {
  if (messages.length === 0) return;

  await pool.query(
    `INSERT INTO "build_log" ("deploymentId", "sequence", "message")
     SELECT $1, start."sequence" + row_number() OVER (ORDER BY line."ordinality"), line."message"
     FROM (SELECT COALESCE(max("sequence"), 0) AS "sequence" FROM "build_log" WHERE "deploymentId" = $1) AS start,
          unnest($2::text[]) WITH ORDINALITY AS line("message", "ordinality")`,
    [deploymentId, messages],
  );
}

export async function listBuildLog(deploymentId: string): Promise<string[]> {
  const result = await pool.query<{ message: string }>(
    'SELECT "message" FROM "build_log" WHERE "deploymentId" = $1 ORDER BY "sequence"',
    [deploymentId],
  );

  return result.rows.map((row) => row.message);
}

/**
 * Deletes Build log lines older than the retention window. Logs are only useful
 * to investigate a recent Build, and an unbounded table would eventually fill
 * the node's disk.
 */
export async function pruneLogs(): Promise<{ lines: number }> {
  const lines = await pool.query(
    `DELETE FROM "build_log" bl
     USING "deployment" d
     WHERE bl."deploymentId" = d."id"
       AND bl."createdAt" < now() - make_interval(days => $1)`,
    [LOG_RETENTION_DAYS],
  );

  return { lines: lines.rowCount ?? 0 };
}
