import { execFile } from "node:child_process";
import { ApiError } from "./api-error.ts";
import { pool } from "./db.ts";
import { triggerDeployment } from "./deployments.ts";

/**
 * Auto-deploy for public repositories. A webhook needs write access to the
 * user's repository, which public Services do not have, so the worker polls the
 * branch head instead: `git ls-remote` against the HTTPS clone URL, no
 * credentials, no rate limit, and it works for any public host — not just
 * GitHub. A push becomes a Deployment on the next pass.
 *
 * The pass is deliberately split from its I/O: `runAutoDeployPass` owns the
 * decision (did the branch move, did someone else already claim it) and the
 * worker supplies the real git, SQL, and Deployment calls, so the logic can be
 * tested without a node, a network, or a build.
 */

/** `git ls-remote` against a slow host must not stall the pass forever. */
const GIT_TIMEOUT_MS = 15_000;

/** How many Services one pass may look at. Bounds the work per interval. */
const PASS_LIMIT = 200;

/** Parallel `git ls-remote` calls. Small: the pass shares a host with builds. */
const PASS_CONCURRENCY = 4;

const SHA_PATTERN = /^[0-9a-f]{40}$/;

export type AutoDeployCandidate = {
  serviceId: string;
  organizationId: string;
  repoUrl: string;
  branch: string;
};

export type AutoDeployCounts = {
  checked: number;
  triggered: number;
  unchanged: number;
  skipped: number;
  failed: number;
};

export type AutoDeployIo = {
  listCandidates: (limit: number) => Promise<AutoDeployCandidate[]>;
  /** Branch tip SHA, or "" when the branch does not exist. Throws on network failure. */
  headSha: (repoUrl: string, branch: string) => Promise<string>;
  /** Atomically records the SHA this pass acts on. False means it was already recorded. */
  claim: (serviceId: string, sha: string) => Promise<boolean>;
  /** Undoes a claim whose Deployment could not start, so a later pass retries it. */
  release: (serviceId: string, sha: string) => Promise<void>;
  trigger: (candidate: AutoDeployCandidate, sha: string) => Promise<void>;
  log: (message: string) => void;
};

/**
 * Parses `git ls-remote --heads <url> refs/heads/<branch>` output. The format is
 * `<sha>\t<ref>`; a missing branch prints nothing. Only a full SHA is accepted,
 * so a protocol error that happens to print something cannot trigger a Build.
 */
export function parseLsRemoteOutput(stdout: string): string {
  const line = stdout
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry !== "");
  if (!line) return "";
  const [sha] = line.split(/\s+/);
  return SHA_PATTERN.test(sha ?? "") ? sha : "";
}

/** Runs `fn` over `items` with at most `limit` in flight at once. */
async function forEachConcurrent<T>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await run(item);
    }
  });
  await Promise.all(workers);
}

/** A Service that is already deploying, or a node that is away, is not a failure. */
function isRetryableConflict(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === "deployment_in_progress" || error.code === "node_unhealthy")
  );
}

/**
 * One polling pass. Each candidate is handled independently: a repository that
 * is gone, private, or unreachable only fails its own Service.
 */
export async function runAutoDeployPass(
  io: AutoDeployIo,
  options: { limit?: number; concurrency?: number } = {},
): Promise<AutoDeployCounts> {
  const counts: AutoDeployCounts = {
    checked: 0,
    triggered: 0,
    unchanged: 0,
    skipped: 0,
    failed: 0,
  };

  const candidates = await io.listCandidates(options.limit ?? PASS_LIMIT);
  const concurrency = options.concurrency ?? PASS_CONCURRENCY;

  await forEachConcurrent(candidates, concurrency, async (candidate) => {
    counts.checked += 1;
    const label = `service ${candidate.serviceId}`;

    let sha: string;
    try {
      sha = await io.headSha(candidate.repoUrl, candidate.branch);
    } catch (error) {
      counts.failed += 1;
      io.log(`${label}: could not read ${candidate.branch} (${describe(error)})`);
      return;
    }

    if (!sha) {
      // A branch that does not exist is a configuration the user can still fix;
      // logging it every pass would flood the worker output.
      counts.skipped += 1;
      return;
    }

    // Claiming before triggering keeps a burst of pushes, or a second worker
    // running the same pass, from building one commit twice.
    if (!(await io.claim(candidate.serviceId, sha))) {
      counts.unchanged += 1;
      return;
    }

    try {
      await io.trigger(candidate, sha);
      counts.triggered += 1;
      io.log(`${label}: auto-deploying ${sha.slice(0, 7)}`);
    } catch (error) {
      if (isRetryableConflict(error)) {
        // The commit was not built: forget the claim so the next pass tries
        // again instead of waiting for the user to push something new.
        await io.release(candidate.serviceId, sha).catch((releaseError) => {
          io.log(`${label}: could not release the claim (${describe(releaseError)})`);
        });
        counts.skipped += 1;
        return;
      }
      counts.failed += 1;
      io.log(`${label}: could not start a Deployment (${describe(error)})`);
    }
  });

  return counts;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The real pass: public Services with auto-deploy on, no Deployment in flight,
 * and not suspended. A suspended Organization already marks its Services
 * suspended, so one status filter covers both cases.
 */
export async function pollAutoDeploy(
  options: { limit?: number; concurrency?: number; log?: (message: string) => void } = {},
): Promise<AutoDeployCounts> {
  const log = options.log ?? (() => undefined);

  return runAutoDeployPass(
    {
      listCandidates: async (limit) => {
        const result = await pool.query<AutoDeployCandidate>(
          `SELECT s."id" AS "serviceId", p."organizationId", s."repoUrl", s."branch"
           FROM "service" s JOIN "project" p ON p."id" = s."projectId"
           WHERE s."autoDeploy"
             AND s."status" <> 'suspended'
             AND (s."previewExpiresAt" IS NULL OR s."previewExpiresAt" > now())
             AND NOT EXISTS (
               SELECT 1 FROM "deployment" d
               WHERE d."serviceId" = s."id"
                 AND d."status" IN ('queued', 'building', 'deploying')
             )
           ORDER BY s."createdAt", s."id"
           LIMIT $1`,
          [limit],
        );
        return result.rows;
      },
      headSha: async (repoUrl, branch) => {
        const stdout = await new Promise<string>((resolve, reject) => {
          execFile(
            "git",
            ["-c", "credential.helper=", "ls-remote", "--heads", repoUrl, `refs/heads/${branch}`],
            {
              timeout: GIT_TIMEOUT_MS,
              maxBuffer: 1024 * 1024,
              env: {
                ...process.env,
                // Public repositories only: fail instead of prompting for a
                // credential that will never come.
                GIT_TERMINAL_PROMPT: "0",
                GIT_ASKPASS: "/bin/false",
              },
            },
            (error, output) => {
              if (error) {
                reject(new Error(error.killed ? "git ls-remote timed out" : error.message.trim()));
                return;
              }
              resolve(output);
            },
          );
        });
        return parseLsRemoteOutput(stdout);
      },
      claim: async (serviceId, sha) => {
        const result = await pool.query(
          `UPDATE "service" SET "lastAutoDeploySha" = $2
           WHERE "id" = $1 AND "lastAutoDeploySha" IS DISTINCT FROM $2
           RETURNING "id"`,
          [serviceId, sha],
        );
        return result.rowCount === 1;
      },
      release: async (serviceId, sha) => {
        await pool.query(
          `UPDATE "service" SET "lastAutoDeploySha" = NULL
           WHERE "id" = $1 AND "lastAutoDeploySha" = $2`,
          [serviceId, sha],
        );
      },
      trigger: async (candidate, sha) => {
        await triggerDeployment({
          organizationId: candidate.organizationId,
          serviceId: candidate.serviceId,
          userId: null,
          commitSha: sha,
        });
      },
      log,
    },
    options,
  );
}
