import { randomBytes } from "node:crypto";
import { pool } from "./db.ts";
import { ApiError } from "./api-error.ts";
import { buildPlatformHostname } from "./platform-domain.ts";
import { getService, normalizeBranch, type ServiceSummary } from "./services.ts";
import { requireService } from "./ownership.ts";
import { stopService } from "./runtime.ts";
import { MAX_SLUG_LENGTH, slugify } from "../slug.ts";

/**
 * Preview environments. A Preview is an ordinary Service row with a parent and
 * a deadline, which means it gets its own Platform Subdomain, container, and
 * Deployment history through the existing deploy path. The parent link keeps it
 * out of the normal Service lists and out of the Quota counts, so a Preview never
 * takes a slot the user wanted for a real Service.
 */

const DEFAULT_TTL_HOURS = 24;
const MAX_TTL_HOURS = 24 * 7;
const HOSTNAME_ATTEMPTS = 5;
const MAX_NAME_LENGTH = 80;

function normalizeTtl(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_TTL_HOURS;
  }

  const hours = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(hours) || hours < 1 || hours > MAX_TTL_HOURS) {
    throw new ApiError(
      400,
      "invalid_preview_ttl",
      `A Preview lifetime must be a whole number of hours between 1 and ${MAX_TTL_HOURS}.`,
    );
  }

  return hours;
}

function randomShortId(): string {
  return randomBytes(4).toString("hex");
}

/**
 * Creates a Preview from the parent's build configuration and copies its
 * Environment Variables. The Volume is deliberately not copied: a Preview must
 * not write to the data the live Service depends on.
 */
export async function createPreview(input: {
  organizationId: string;
  serviceId: string;
  branch?: unknown;
  ttlHours?: unknown;
}): Promise<ServiceSummary> {
  const parent = await getService(input.organizationId, input.serviceId);
  if (parent.previewOfServiceId) {
    throw new ApiError(
      400,
      "preview_of_preview",
      "A Preview environment cannot have its own Preview environments.",
    );
  }

  const branch = normalizeBranch(input.branch ?? parent.branch);
  const ttlHours = normalizeTtl(input.ttlHours);
  const name = `${parent.name} (${branch})`.slice(0, MAX_NAME_LENGTH);
  const branchSlug = slugify(branch) || "preview";
  const slug = `${parent.slug}-${branchSlug}`.slice(0, MAX_SLUG_LENGTH).replace(/-+$/g, "");
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1_000);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    let previewId: string | null = null;
    for (let attempt = 0; attempt < HOSTNAME_ATTEMPTS && !previewId; attempt += 1) {
      try {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO "service" ("id", "projectId", "name", "slug", "repoUrl", "branch",
             "dockerfilePath", "containerPort", "healthPath", "platformHostname",
             "autoDeploy", "previewOfServiceId", "previewExpiresAt")
           VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10, $11)
           RETURNING "id"`,
          [
            parent.projectId,
            name,
            slug,
            parent.repoUrl,
            branch,
            parent.dockerfilePath,
            parent.containerPort,
            parent.healthPath,
            buildPlatformHostname(slug, randomShortId()),
            parent.id,
            expiresAt,
          ],
        );
        previewId = inserted.rows[0].id;
      } catch (error) {
        if ((error as { constraint?: string }).constraint === "service_platform_hostname_key") {
          continue;
        }
        throw error;
      }
    }

    if (!previewId) {
      throw new ApiError(
        500,
        "hostname_generation_failed",
        "A Platform Subdomain could not be generated for this Preview.",
      );
    }

    // The sealed ciphertext is copied as-is: the Preview runs in the same
    // Organization, and decrypting here would only spread plaintext further.
    await client.query(
      `INSERT INTO "environment_variable" ("id", "serviceId", "key", "valueCiphertext")
       SELECT gen_random_uuid()::text, $1, "key", "valueCiphertext"
       FROM "environment_variable" WHERE "serviceId" = $2`,
      [previewId, parent.id],
    );

    await client.query("COMMIT");

    return getService(input.organizationId, previewId);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Lists the Preview environments of one Service, newest last. */
export async function listPreviews(
  organizationId: string,
  serviceId: string,
): Promise<ServiceSummary[]> {
  await requireService(organizationId, serviceId);

  const rows = await pool.query<{ id: string }>(
    'SELECT "id" FROM "service" WHERE "previewOfServiceId" = $1 ORDER BY "createdAt", "id"',
    [serviceId],
  );

  return Promise.all(rows.rows.map((row) => getService(organizationId, row.id)));
}

/**
 * Stops every Preview whose deadline passed. The row stays so the panel can show
 * that the Preview expired; deploying it again is an explicit action.
 */
export async function expirePreviews(): Promise<number> {
  const rows = await pool.query<{ id: string; organizationId: string }>(
    `SELECT s."id", p."organizationId"
     FROM "service" s JOIN "project" p ON p."id" = s."projectId"
     WHERE s."previewOfServiceId" IS NOT NULL
       AND s."previewExpiresAt" IS NOT NULL
       AND s."previewExpiresAt" <= now()
       AND s."status" IN ('running', 'failed', 'deploying')`,
  );

  let stopped = 0;
  for (const row of rows.rows) {
    try {
      await stopService(row.organizationId, row.id);
      stopped += 1;
    } catch (error) {
      console.error(`could not stop expired Preview ${row.id}`, error);
    }
  }

  return stopped;
}
