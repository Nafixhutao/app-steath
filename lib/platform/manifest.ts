import { pool } from "./db.ts";
import { requireService } from "./ownership.ts";

/**
 * A Service's configuration as one read-only document. It is the manifest a user
 * can keep next to their repository: the same fields the dashboard edits, with
 * Environment Variable names but never their values.
 *
 * `drift` is the same question `needsRedeploy` asks: has the configuration moved
 * on since the Deployment that is actually serving traffic started? Nothing is
 * applied from this document, so there is exactly one source of truth (the
 * Service row) and one representation of it (this manifest).
 */
export type ServiceManifest = {
  version: 1;
  service: {
    name: string;
    slug: string;
    repoUrl: string;
    branch: string;
    dockerfilePath: string;
    containerPort: number;
    healthPath: string | null;
    cpuLimit: number;
    memoryLimitMb: number;
    autoDeploy: boolean;
  };
  volume: { mountPath: string; sizeMb: number } | null;
  environment: string[];
  revision: number;
  liveRevision: number | null;
  drift: boolean;
};

export async function loadServiceManifest(
  organizationId: string,
  serviceId: string,
): Promise<ServiceManifest> {
  await requireService(organizationId, serviceId);

  const result = await pool.query<{
    name: string;
    slug: string;
    repoUrl: string;
    branch: string;
    dockerfilePath: string;
    containerPort: number;
    healthPath: string | null;
    cpuLimit: string;
    memoryLimitMb: number;
    autoDeploy: boolean;
    envRevision: number;
    mountPath: string | null;
    sizeMb: number | null;
    liveRevision: number | null;
    environment: string[];
  }>(
    `SELECT s."name", s."slug", s."repoUrl", s."branch", s."dockerfilePath",
            s."containerPort", s."healthPath", s."cpuLimit", s."memoryLimitMb",
            s."autoDeploy", s."envRevision",
            v."mountPath", v."sizeMb",
            live."envRevision" AS "liveRevision",
            COALESCE((
              SELECT json_agg(e."key" ORDER BY e."key")
              FROM "environment_variable" e WHERE e."serviceId" = s."id"
            ), '[]') AS "environment"
     FROM "service" s
     LEFT JOIN "volume" v ON v."serviceId" = s."id"
     LEFT JOIN LATERAL (
       SELECT d."envRevision" FROM "deployment" d
       WHERE d."serviceId" = s."id" AND d."status" = 'running'
       ORDER BY d."finishedAt" DESC NULLS LAST, d."id" DESC
       LIMIT 1
     ) live ON true
     WHERE s."id" = $1`,
    [serviceId],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error(`Service ${serviceId} disappeared while reading its manifest.`);
  }

  const liveRevision = row.liveRevision ?? null;

  return {
    version: 1,
    service: {
      name: row.name,
      slug: row.slug,
      repoUrl: row.repoUrl,
      branch: row.branch,
      dockerfilePath: row.dockerfilePath,
      containerPort: row.containerPort,
      healthPath: row.healthPath,
      cpuLimit: Number(row.cpuLimit),
      memoryLimitMb: row.memoryLimitMb,
      autoDeploy: row.autoDeploy,
    },
    volume: row.mountPath && row.sizeMb ? { mountPath: row.mountPath, sizeMb: row.sizeMb } : null,
    environment: row.environment,
    revision: row.envRevision,
    liveRevision,
    drift: liveRevision !== null && row.envRevision > liveRevision,
  };
}
