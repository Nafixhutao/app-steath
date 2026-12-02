import { pool } from "@/lib/platform/db";

/**
 * Platform-wide reads the assistant needs but no admin page asks for: a
 * deployment by id without first knowing its Organization, a filtered
 * deployment list, and an account search. They live here rather than in the
 * route layer so the tool wrapper and the tests share one implementation.
 */

export type AdminDeployment = {
  id: string;
  serviceId: string;
  serviceName: string;
  projectId: string;
  projectName: string;
  organizationId: string;
  organizationName: string;
  status: string;
  commitSha: string | null;
  imageRef: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

type DeploymentRow = {
  id: string;
  service_id: string;
  service_name: string;
  project_id: string;
  project_name: string;
  organization_id: string;
  organization_name: string;
  status: string;
  commit_sha: string | null;
  image_ref: string | null;
  error_message: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};

const DEPLOYMENT_SELECT = `
  SELECT d."id",
         s."id" AS "service_id", s."name" AS "service_name",
         p."id" AS "project_id", p."name" AS "project_name",
         o."id" AS "organization_id", o."name" AS "organization_name",
         d."status", d."commitSha" AS "commit_sha", d."imageRef" AS "image_ref",
         d."errorMessage" AS "error_message",
         d."createdAt" AS "created_at", d."startedAt" AS "started_at",
         d."finishedAt" AS "finished_at"
  FROM "deployment" d
  JOIN "service" s ON s."id" = d."serviceId"
  JOIN "project" p ON p."id" = s."projectId"
  JOIN "organization" o ON o."id" = p."organizationId"
`;

function toDeployment(row: DeploymentRow): AdminDeployment {
  return {
    id: row.id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    projectId: row.project_id,
    projectName: row.project_name,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    status: row.status,
    commitSha: row.commit_sha,
    imageRef: row.image_ref,
    errorMessage: row.error_message,
    createdAt: row.created_at.toISOString(),
    startedAt: row.started_at ? row.started_at.toISOString() : null,
    finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
  };
}

export async function listDeploymentsForAdmin(options: {
  status?: string | null;
  sinceMinutes: number;
  limit: number;
}): Promise<{ items: AdminDeployment[]; total: number }> {
  const limit = Math.min(Math.max(options.limit, 1), 50);
  const sinceMinutes = Math.min(Math.max(options.sinceMinutes, 5), 7 * 24 * 60);

  const [rows, total] = await Promise.all([
    pool.query<DeploymentRow>(
      `${DEPLOYMENT_SELECT}
       WHERE ($1::text IS NULL OR d."status" = $1)
         AND d."createdAt" >= now() - make_interval(mins => $2::int)
       ORDER BY d."createdAt" DESC
       LIMIT $3`,
      [options.status ?? null, sinceMinutes, limit],
    ),
    pool.query<{ count: string }>(
      `SELECT count(*)::text AS "count"
       FROM "deployment" d
       WHERE ($1::text IS NULL OR d."status" = $1)
         AND d."createdAt" >= now() - make_interval(mins => $2::int)`,
      [options.status ?? null, sinceMinutes],
    ),
  ]);

  return {
    items: rows.rows.map(toDeployment),
    total: Number(total.rows[0]?.count ?? 0),
  };
}

export async function getDeploymentForAdmin(deploymentId: string): Promise<AdminDeployment | null> {
  const result = await pool.query<DeploymentRow>(`${DEPLOYMENT_SELECT} WHERE d."id" = $1`, [
    deploymentId,
  ]);

  const row = result.rows[0];
  return row ? toDeployment(row) : null;
}

export type AdminAccountSummary = {
  id: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
  createdAt: string;
};

export async function searchAdminAccounts(
  query: string,
  limit: number,
): Promise<AdminAccountSummary[]> {
  // `%` and `_` are ILIKE wildcards; an admin searching for "a_b" must not match
  // every row, so they are escaped before the pattern is built.
  const pattern = `%${query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

  const result = await pool.query<{
    id: string;
    email: string;
    name: string | null;
    email_verified: boolean;
    created_at: Date;
  }>(
    `SELECT "id", "email", "name", "emailVerified" AS "email_verified", "createdAt" AS "created_at"
     FROM "user"
     WHERE "email" ILIKE $1 ESCAPE '\\' OR "name" ILIKE $1 ESCAPE '\\'
     ORDER BY "createdAt" DESC
     LIMIT $2`,
    [pattern, Math.min(Math.max(limit, 1), 20)],
  );

  return result.rows.map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    emailVerified: row.email_verified,
    createdAt: row.created_at.toISOString(),
  }));
}
