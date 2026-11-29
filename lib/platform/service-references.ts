import { pool } from "./db.ts";
import { ApiError } from "./api-error.ts";
import { decryptSecret } from "./secrets.ts";

/**
 * Cross-Service Environment Variable references.
 *
 * A value may name another Service in the same Project with
 * `${{service-slug.KEY}}`. `URL` is the referenced Service's Platform Subdomain,
 * and any other key is that Service's Environment Variable. References are
 * resolved when a Deployment starts, and the dependency rows recorded here make
 * a change on the target mark its dependents as needing a redeploy.
 */

const REFERENCE_PATTERN = /\$\{\{\s*([a-z0-9][a-z0-9-]*)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** How deep a chain of references may go before it is treated as a mistake. */
const MAX_REFERENCE_DEPTH = 16;

export type ServiceReference = { slug: string; key: string };

type ProjectService = {
  id: string;
  slug: string;
  platformHostname: string;
  envRevision: number;
  variables: Map<string, string>;
};

export function parseServiceReferences(value: string): ServiceReference[] {
  const references: ServiceReference[] = [];
  for (const match of value.matchAll(REFERENCE_PATTERN)) {
    references.push({ slug: match[1], key: match[2] });
  }

  return references;
}

/**
 * Loads every Service in the Project with its decrypted variables, because a
 * reference may point at a Service that is itself a reference. One query keeps
 * the snapshot consistent with the revision the Deployment records.
 */
async function loadProjectServices(serviceId: string): Promise<{
  services: Map<string, ProjectService>;
  root: ProjectService;
}> {
  const result = await pool.query<{
    id: string;
    slug: string;
    platformHostname: string;
    envRevision: number;
    key: string | null;
    valueCiphertext: string | null;
  }>(
    `SELECT s."id", s."slug", s."platformHostname", s."envRevision",
            e."key", e."valueCiphertext"
     FROM "service" s
     LEFT JOIN "environment_variable" e ON e."serviceId" = s."id"
     WHERE s."projectId" = (SELECT "projectId" FROM "service" WHERE "id" = $1)
     ORDER BY s."id", e."key"`,
    [serviceId],
  );

  const services = new Map<string, ProjectService>();
  for (const row of result.rows) {
    let service = services.get(row.id);
    if (!service) {
      service = {
        id: row.id,
        slug: row.slug,
        platformHostname: row.platformHostname,
        envRevision: row.envRevision,
        variables: new Map(),
      };
      services.set(row.id, service);
    }
    if (row.key !== null && row.valueCiphertext !== null) {
      service.variables.set(row.key, decryptSecret(row.valueCiphertext));
    }
  }

  const root = services.get(serviceId);
  if (!root) {
    throw new ApiError(404, "service_not_found", "Service not found.");
  }

  return { services, root };
}

/**
 * Finds the one Service a slug names. Two Services in one Project may share a
 * slug because the platform does not require unique names, so an ambiguous
 * reference is refused instead of silently picking one.
 */
function findBySlug(
  services: Map<string, ProjectService>,
  slug: string,
  owner: ProjectService,
): ProjectService | null {
  const matches = [...services.values()].filter((service) => service.slug === slug);
  if (matches.length === 0) {
    return null;
  }
  if (matches.length > 1) {
    throw new ApiError(
      409,
      "environment_reference_ambiguous",
      `"${owner.slug}" references "${slug}", but more than one Service in this Project uses that slug. Rename one of them.`,
    );
  }

  return matches[0];
}

function referenceError(
  code: string,
  owner: ProjectService,
  slug: string,
  key: string,
  detail: string,
): ApiError {
  return new ApiError(409, code, `"${owner.slug}" references ${slug}.${key}, but ${detail}`);
}

/**
 * Resolves one key of one Service, following references recursively. The stack
 * is the path that led here, so a cycle produces a message naming the chain
 * instead of recursing forever.
 */
function resolveKey(
  service: ProjectService,
  key: string,
  services: Map<string, ProjectService>,
  stack: string[],
): string {
  if (key.toUpperCase() === "URL") {
    return `https://${service.platformHostname}`;
  }

  const marker = `${service.id}:${key}`;
  if (stack.includes(marker)) {
    const chain = [...stack, marker]
      .map((entry) => {
        const [id, name] = entry.split(":");
        const owner = [...services.values()].find((candidate) => candidate.id === id);
        return `${owner?.slug ?? id}.${name}`;
      })
      .join(" -> ");
    throw new ApiError(
      409,
      "environment_reference_cycle",
      `Environment Variables form a cycle: ${chain}.`,
    );
  }
  if (stack.length >= MAX_REFERENCE_DEPTH) {
    throw new ApiError(
      409,
      "environment_reference_too_deep",
      `Environment Variable references are nested more than ${MAX_REFERENCE_DEPTH} levels deep.`,
    );
  }

  const value = service.variables.get(key);
  if (value === undefined) {
    throw new ApiError(
      409,
      "environment_reference_missing",
      `"${service.slug}" has no Environment Variable named ${key}. Create it, or use URL for the Service address.`,
    );
  }

  return resolveValue(value, service, services, [...stack, marker]);
}

function resolveValue(
  value: string,
  owner: ProjectService,
  services: Map<string, ProjectService>,
  stack: string[],
): string {
  return value.replace(REFERENCE_PATTERN, (_match, slug: string, key: string) => {
    const target = findBySlug(services, slug, owner);
    if (!target) {
      throw referenceError(
        "environment_reference_missing",
        owner,
        slug,
        key,
        "this Project has no Service with that slug.",
      );
    }

    return resolveKey(target, key, services, stack);
  });
}

/**
 * Returns the variables a Deployment should run with, references resolved. The
 * revision comes from the same snapshot, so the Deployment records exactly the
 * revision it started with.
 */
export async function loadDeploymentEnvironment(
  serviceId: string,
): Promise<{ revision: number; environment: Array<{ name: string; value: string }> }> {
  const { services, root } = await loadProjectServices(serviceId);

  return {
    revision: root.envRevision,
    environment: [...root.variables.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, value]) => ({
        name,
        value: resolveValue(value, root, services, [`${root.id}:${name}`]),
      })),
  };
}

/**
 * Rejects a value that names a Service this Project does not have, or names an
 * ambiguous slug. A missing key is left to the Deployment: the target Service may
 * legitimately gain the variable later.
 */
export async function validateServiceReferences(serviceId: string, value: string): Promise<void> {
  const references = parseServiceReferences(value);
  if (references.length === 0) {
    return;
  }

  const { services, root } = await loadProjectServices(serviceId);
  for (const reference of references) {
    if (!findBySlug(services, reference.slug, root)) {
      throw referenceError(
        "environment_reference_missing",
        root,
        reference.slug,
        reference.key,
        "this Project has no Service with that slug.",
      );
    }
  }
}

/**
 * Recomputes which Services one Service references, replacing the previous rows.
 * Dependent revisions are bumped separately by `bumpDependentRevisions`, which is
 * what makes the dashboard say a container is running stale values.
 */
export async function refreshServiceReferences(serviceId: string): Promise<void> {
  const { services, root } = await loadProjectServices(serviceId);
  const targets = new Set<string>();

  for (const value of root.variables.values()) {
    for (const reference of parseServiceReferences(value)) {
      // The value was validated before it was written; a Service that vanished
      // in between simply stops being a dependency.
      const target = [...services.values()].find((service) => service.slug === reference.slug);
      if (target && target.id !== serviceId) {
        targets.add(target.id);
      }
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query('DELETE FROM "service_env_dependency" WHERE "serviceId" = $1', [serviceId]);
    for (const targetId of targets) {
      await client.query(
        `INSERT INTO "service_env_dependency" ("serviceId", "dependsOnServiceId")
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [serviceId, targetId],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Bumps the revision of every Service that (directly or transitively) references
 * this one, so a target's changed variable is visible as "needs redeploy".
 */
export async function bumpDependentRevisions(serviceId: string): Promise<void> {
  await pool.query(
    `WITH RECURSIVE "dependents" ("serviceId") AS (
       SELECT "serviceId" FROM "service_env_dependency" WHERE "dependsOnServiceId" = $1
       UNION
       SELECT d."serviceId"
       FROM "service_env_dependency" d
       JOIN "dependents" x ON d."dependsOnServiceId" = x."serviceId"
     )
     UPDATE "service" SET "envRevision" = "envRevision" + 1
     WHERE "id" IN (SELECT "serviceId" FROM "dependents")`,
    [serviceId],
  );
}
