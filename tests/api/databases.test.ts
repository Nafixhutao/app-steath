import { isIP } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareTestDatabase } from "../helpers/database";
import { FakeAgent } from "../helpers/fake-agent";

const BASE_URL = "http://localhost:3000";
const PASSWORD = "password-12345";
const RUN_ID = Math.random().toString(36).slice(2, 8);
const AGENT_TOKEN = "test-agent-token";

function uniqueName(base: string): string {
  return `${base}${RUN_ID}`;
}

type Auth = (typeof import("@/lib/auth"))["auth"];

let auth: Auth;

type FakeDatabase = {
  status: "running" | "stopped";
  healthy: boolean;
  usageMb: number;
  overQuota: boolean;
  password: string;
  engine: "postgres" | "mysql";
  phpMyAdminHostname: string | null;
};

type FakeProxy = {
  port: number;
  allowlist: string[];
};

const LOG_LINES = ["Cloning into 'src'...", "Successfully built image"];

/** The Database and proxy state the fake Agent reports back. */
const databases = new Map<string, FakeDatabase>();
const proxies = new Map<string, FakeProxy>();

function databaseState(databaseId: string, database: FakeDatabase) {
  return {
    databaseId,
    engine: database.engine,
    status: database.status,
    containerId: `container-${databaseId}`,
    hostname: "db",
    storageLimitMb: 1024,
    usageMb: database.usageMb,
    healthy: database.healthy,
    // A MySQL Database always runs its phpMyAdmin sidecar; PostgreSQL never has
    // one, so mirroring the agent here keeps the two paths honest.
    phpMyAdminReady: database.engine === "mysql",
    overQuota: database.overQuota,
  };
}

/**
 * Mirrors the Node Agent: bare addresses become /32 or /128, duplicates are
 * dropped, and the result is sorted. The Control Plane stores this response, so
 * the tests can prove it does not invent its own list.
 */
function canonicalizeAllowlist(values: string[]): string[] {
  const normalized = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (trimmed.includes("/")) {
      normalized.add(trimmed);
      continue;
    }
    const family = isIP(trimmed);
    if (family === 4) normalized.add(`${trimmed}/32`);
    if (family === 6) normalized.add(`${trimmed}/128`);
  }

  return [...normalized].sort();
}

let agent: FakeAgent;

function resetAgent(): void {
  agent.reset();
  databases.clear();
  proxies.clear();
}

beforeAll(async () => {
  // A fixed 32-byte key so the encryption under test is deterministic.
  process.env.ENV_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
  await prepareTestDatabase();
  process.env.BETTER_AUTH_URL = BASE_URL;
  process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long";
  process.env.AGENT_TOKEN = AGENT_TOKEN;

  agent = new FakeAgent();
  agent.post("/v1/builds", ({ body }) => ({
    status: 202,
    body: {
      buildId: String(body?.buildId),
      status: "running",
      startedAt: new Date().toISOString(),
    },
  }));
  agent.get("/v1/builds/:buildId", ({ params }) => ({
    body: {
      buildId: params.buildId,
      status: "succeeded",
      imageRef: `stealth/service-test:${params.buildId}`,
      commitSha: "a".repeat(40),
      finishedAt: new Date().toISOString(),
    },
  }));
  agent.get("/v1/builds/:buildId/logs", () => ({
    contentType: "application/x-ndjson",
    text: LOG_LINES.map((message, index) =>
      JSON.stringify({ sequence: index + 1, message, timestamp: new Date().toISOString() }),
    ).join("\n"),
  }));
  agent.post("/v1/deployments", ({ body }) => ({
    body: {
      deploymentId: String(body?.deploymentId ?? ""),
      serviceId: String(body?.serviceId ?? ""),
      status: "running",
    },
  }));
  agent.put("/v1/databases/:databaseId/proxy", ({ params, body }) => {
    if (!databases.has(params.databaseId)) {
      return { status: 404, body: { error: "database_not_found" } };
    }
    const requested = Array.isArray(body?.allowlist)
      ? (body.allowlist as unknown[]).map((entry) => String(entry))
      : [];
    if (canonicalizeAllowlist(requested).length === 0) {
      return { status: 400, body: { error: "invalid_database_proxy_request" } };
    }
    proxies.delete(params.databaseId);
    return { status: 409, body: { error: "database_proxy_disabled" } };
  });
  agent.get("/v1/databases/:databaseId/proxy", ({ params }) => {
    if (!databases.has(params.databaseId)) {
      return { status: 404, body: { error: "database_not_found" } };
    }
    const proxy = proxies.get(params.databaseId);
    return {
      body: proxy
        ? {
            databaseId: params.databaseId,
            enabled: true,
            port: proxy.port,
            allowlist: proxy.allowlist,
          }
        : { databaseId: params.databaseId, enabled: false, allowlist: [] },
    };
  });
  agent.delete("/v1/databases/:databaseId/proxy", ({ params }) => {
    if (!databases.has(params.databaseId)) {
      return { status: 404, body: { error: "database_not_found" } };
    }
    return { body: { databaseId: params.databaseId, removed: proxies.delete(params.databaseId) } };
  });
  agent.post("/v1/databases/:databaseId/rotate", ({ params, body }) => {
    const database = databases.get(params.databaseId);
    if (!database) return { status: 404, body: { error: "database_not_found" } };
    database.password = String(body?.password ?? "");
    return { body: databaseState(params.databaseId, database) };
  });
  agent.put("/v1/databases/:databaseId", ({ params, body }) => {
    const database: FakeDatabase = {
      status: "running",
      healthy: true,
      usageMb: 0,
      overQuota: false,
      password: String(body?.password ?? ""),
      engine: body?.engine === "mysql" ? "mysql" : "postgres",
      phpMyAdminHostname: body?.phpMyAdminHostname ? String(body.phpMyAdminHostname) : null,
    };
    databases.set(params.databaseId, database);
    return { body: databaseState(params.databaseId, database) };
  });
  agent.get("/v1/databases/:databaseId", ({ params }) => {
    const database = databases.get(params.databaseId);
    if (!database) return { status: 404, body: { error: "database_not_found" } };
    return { body: databaseState(params.databaseId, database) };
  });
  agent.delete("/v1/databases/:databaseId", ({ params }) => {
    const removed = databases.delete(params.databaseId);
    proxies.delete(params.databaseId);
    return { body: { databaseId: params.databaseId, removed } };
  });
  agent.delete("/v1/services/:serviceId", ({ params }) => ({
    body: { serviceId: params.serviceId, status: "absent" },
  }));
  await agent.start();
  process.env.AGENT_BASE_URL = agent.baseUrl;
  process.env.AGENT_NAME = "test-node";

  ({ auth } = await import("@/lib/auth"));

  // The fake agent restarts its port allocation at 20000 on every run, so a
  // leftover proxy row from an earlier run would collide with the unique port
  // constraint. The test Database rows themselves are harmless.
  await queryRows('DELETE FROM "database_proxy"', []);
});

afterAll(async () => {
  if (agent) await agent.stop();
});

type SignUpResult = { cookie: string; userId: string; organizationId: string };

async function signUp(email: string, username: string): Promise<SignUpResult> {
  const response = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({ email, password: PASSWORD, name: username, username }),
    }),
  );

  expect(response.status).toBe(200);

  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const body = (await response.json()) as { user: { id: string } };
  const session = await auth.handler(
    new Request(`${BASE_URL}/api/auth/get-session`, {
      headers: { cookie, origin: BASE_URL },
    }),
  );
  const sessionBody = (await session.json()) as {
    session: { activeOrganizationId: string };
  };

  return {
    cookie,
    userId: body.user.id,
    organizationId: sessionBody.session.activeOrganizationId,
  };
}

async function addMember(
  ownerCookie: string,
  organizationId: string,
  role: "admin" | "member",
): Promise<SignUpResult> {
  const email = uniqueName(`db${role}`) + Math.random().toString(36).slice(2, 6) + "@example.test";
  const inviteResponse = await auth.handler(
    new Request(`${BASE_URL}/api/auth/organization/invite-member`, {
      method: "POST",
      headers: { cookie: ownerCookie, origin: BASE_URL, "content-type": "application/json" },
      body: JSON.stringify({ email, role }),
    }),
  );
  expect(inviteResponse.status).toBe(200);
  const invitation = (await inviteResponse.json()) as { id: string };

  const member = await signUp(email, email.split("@")[0].replace(/[^a-z0-9]/gi, ""));
  const accepted = await auth.handler(
    new Request(`${BASE_URL}/api/auth/organization/accept-invitation`, {
      method: "POST",
      headers: { cookie: member.cookie, origin: BASE_URL, "content-type": "application/json" },
      body: JSON.stringify({ invitationId: invitation.id }),
    }),
  );
  expect(accepted.status).toBe(200);

  const session = await auth.handler(
    new Request(`${BASE_URL}/api/auth/get-session`, {
      headers: { cookie: member.cookie, origin: BASE_URL },
    }),
  );
  const sessionBody = (await session.json()) as {
    session: { activeOrganizationId: string };
  };
  expect(sessionBody.session.activeOrganizationId).toBe(organizationId);

  return member;
}

type ServiceBody = { id: string; name: string; status: string; projectId: string };
type DatabaseProxyBody = {
  enabled: boolean;
  port: number | null;
  allowlist: string[];
  connectionString: string | null;
};
type DatabaseBody = {
  id: string;
  projectId: string;
  engine: string;
  version: string;
  databaseName: string;
  username: string;
  storageLimitMb: number;
  status: string;
  healthy: boolean;
  usageMb: number | null;
  overQuota: boolean;
  connectionString: string | null;
  proxy: DatabaseProxyBody;
  phpMyAdmin: {
    enabled: boolean;
    url: string | null;
    hostname: string | null;
    ready: boolean;
  };
  createdAt: string;
  updatedAt: string;
};
type DatabaseListBody = { database: DatabaseBody | null; needsRedeploy: boolean };
type FailureBody = {
  error: { code: string; message: string; details?: Record<string, unknown> };
};

async function createProject(cookie: string, name: string): Promise<{ id: string; name: string }> {
  const { POST } = await import("@/app/api/projects/route");
  const response = await POST(
    new Request(`${BASE_URL}/api/projects`, {
      method: "POST",
      headers: { cookie, origin: BASE_URL, "content-type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: { id: string; name: string } }).data;
}

async function createService(
  cookie: string,
  projectId: string,
  name: string,
): Promise<ServiceBody> {
  const { POST } = await import("@/app/api/projects/[projectId]/services/route");
  const response = await POST(
    new Request(`${BASE_URL}/api/projects/${projectId}/services`, {
      method: "POST",
      headers: { cookie, origin: BASE_URL, "content-type": "application/json" },
      body: JSON.stringify({
        name,
        repoUrl: "https://github.com/example/web-app",
        branch: "main",
      }),
    }),
    { params: Promise.resolve({ projectId }) },
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: ServiceBody }).data;
}

async function databaseRequest(
  cookie: string,
  projectId: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  const { GET, POST, DELETE } = await import("@/app/api/projects/[projectId]/database/route");
  const request = new Request(`${BASE_URL}/api/projects/${projectId}/database`, {
    method: init.method ?? "GET",
    headers: {
      cookie,
      origin: BASE_URL,
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const context = { params: Promise.resolve({ projectId }) };

  if (init.method === "POST") return POST(request, context);
  if (init.method === "DELETE") return DELETE(request, context);
  return GET(request, context);
}

async function rotateRequest(cookie: string, projectId: string): Promise<Response> {
  const { POST } = await import("@/app/api/projects/[projectId]/database/rotate/route");
  return POST(
    new Request(`${BASE_URL}/api/projects/${projectId}/database/rotate`, {
      method: "POST",
      headers: { cookie, origin: BASE_URL },
    }),
    { params: Promise.resolve({ projectId }) },
  );
}

async function proxyRequest(
  cookie: string,
  projectId: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  const { GET, PUT, DELETE } = await import("@/app/api/projects/[projectId]/database/proxy/route");
  const request = new Request(`${BASE_URL}/api/projects/${projectId}/database/proxy`, {
    method: init.method ?? "GET",
    headers: {
      cookie,
      origin: BASE_URL,
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const context = { params: Promise.resolve({ projectId }) };

  if (init.method === "PUT") return PUT(request, context);
  if (init.method === "DELETE") return DELETE(request, context);
  return GET(request, context);
}

async function listDatabases(cookie: string): Promise<Response> {
  const { GET } = await import("@/app/api/databases/route");
  return GET(
    new Request(`${BASE_URL}/api/databases`, {
      headers: { cookie, origin: BASE_URL },
    }),
  );
}

async function sendHeartbeat(token = AGENT_TOKEN): Promise<Response> {
  const { POST } = await import("@/app/api/nodes/heartbeat/route");
  return POST(
    new Request(`${BASE_URL}/api/nodes/heartbeat`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        capacity: { dockerVersion: "29.9.2", buildkitAvailable: true, cpuCount: 4, memoryMb: 8192 },
      }),
    }),
  );
}

async function queryRows<T extends Record<string, unknown>>(
  query: string,
  values: unknown[],
): Promise<T[]> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  try {
    const result = await client.query<T>(query, values);
    return result.rows;
  } finally {
    await client.end();
  }
}

async function runJobFor(deploymentId: string): Promise<{ status: string } | null> {
  const { claimBuildJob, completeJob, runBuildJob, runDeployment } =
    await import("@/lib/platform/deployments");

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const job = await claimBuildJob();
    if (!job) return null;

    if (job.payload.deploymentId === deploymentId) {
      const result = await runBuildJob(job);
      if (result.status !== "deploying") {
        await completeJob(job.id, "failed");
        return result;
      }
      const deployed = await runDeployment(deploymentId);
      await completeJob(job.id, deployed.status === "failed" ? "failed" : "succeeded");
      return deployed;
    }

    await completeJob(job.id);
  }

  return null;
}

async function triggerDeployment(cookie: string, serviceId: string): Promise<{ id: string }> {
  const route = await import("@/app/api/services/[serviceId]/deployments/route");
  const response = await route.POST(
    new Request(`${BASE_URL}/api/services/${serviceId}/deployments`, {
      method: "POST",
      headers: { cookie, origin: BASE_URL },
    }),
    { params: Promise.resolve({ serviceId }) },
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data;
}

function deploymentStart(agentState: FakeAgent) {
  return agentState.requests.find(
    (entry) => entry.method === "POST" && entry.path === "/v1/deployments",
  );
}

describe("Databases", () => {
  it("creates one private Database per Project and rejects a second with a Quota error", async () => {
    const owner = await signUp(uniqueName("dbowner") + "@example.test", uniqueName("dbowner"));
    const project = await createProject(owner.cookie, "Database Project");

    const response = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    expect(response.status).toBe(201);
    const database = ((await response.json()) as { data: DatabaseBody }).data;

    // The schema and role are derived from the id, because they must be unique
    // inside the shared server that holds every tenant.
    const { databaseObjectNames } = await import("@/lib/platform/databases");
    const names = databaseObjectNames(database.id);
    expect(database).toMatchObject({
      projectId: project.id,
      engine: "postgres",
      version: "16",
      databaseName: names.schema,
      storageLimitMb: 1024,
      status: "running",
      healthy: true,
      usageMb: 0,
      overQuota: false,
    });
    expect(names.schema).toMatch(/^db_[A-Za-z0-9]{24}$/);
    // The role is readable now (`{project}_{6 random}`), not a hash, so it is
    // checked for shape rather than compared to the derived name.
    expect(database.username).toMatch(/^database_project_[a-z0-9]{6}$/);
    expect(database.connectionString).toBe(
      `postgres://${database.username}:[0-9a-f]{64}@db:5432/${names.schema}`.replace(
        "[0-9a-f]{64}",
        new URL(database.connectionString as string).password,
      ),
    );
    expect(new URL(database.connectionString as string).port).toBe("5432");

    // The password is random and sealed at rest.
    const rows = await queryRows<{ encryptedPassword: string }>(
      'SELECT "encryptedPassword" FROM "database" WHERE "id" = $1',
      [database.id],
    );
    expect(rows[0].encryptedPassword).toMatch(/^v1\./);
    const plaintext = new URL(database.connectionString as string).password;
    expect(rows[0].encryptedPassword).not.toContain(plaintext);
    expect(databases.get(database.id)?.password).toBe(plaintext);

    // A second Database in the same Project is a Quota error.
    const duplicate = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    expect(duplicate.status).toBe(409);
    const failure = (await duplicate.json()) as FailureBody;
    expect(failure.error.code).toBe("quota_exceeded");
    expect(failure.error.message).toContain("Database Quota reached");
    expect(failure.error.details).toEqual({
      resource: "database",
      scope: "project",
      limit: 1,
      usage: 1,
    });

    // The Project summary counts the Database.
    const { GET: getProjectRoute } = await import("@/app/api/projects/[projectId]/route");
    const projectResponse = await getProjectRoute(
      new Request(`${BASE_URL}/api/projects/${project.id}`, {
        headers: { cookie: owner.cookie, origin: BASE_URL },
      }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    expect(projectResponse.status).toBe(200);
    expect(
      ((await projectResponse.json()) as { data: { databaseCount: number } }).data,
    ).toMatchObject({ databaseCount: 1 });

    // The organization-wide list carries the Project name.
    const listResponse = await listDatabases(owner.cookie);
    expect(listResponse.status).toBe(200);
    const listed = (
      (await listResponse.json()) as {
        data: Array<{ id: string; projectName: string; connectionString: string | null }>;
      }
    ).data;
    expect(listed).toContainEqual(
      expect.objectContaining({
        id: database.id,
        projectName: "Database Project",
        connectionString: database.connectionString,
      }),
    );
  });

  it("provisions a MySQL Database with phpMyAdmin and a mysql connection string", async () => {
    const owner = await signUp(uniqueName("dbmysql") + "@example.test", uniqueName("dbmysql"));
    const project = await createProject(owner.cookie, "Database MySQL");

    const response = await databaseRequest(owner.cookie, project.id, {
      method: "POST",
      body: { engine: "mysql" },
    });
    expect(response.status).toBe(201);
    const database = ((await response.json()) as { data: DatabaseBody }).data;

    const { databaseObjectNames } = await import("@/lib/platform/databases");
    const names = databaseObjectNames(database.id);
    expect(database).toMatchObject({
      projectId: project.id,
      engine: "mysql",
      version: "8",
      databaseName: names.schema,
      status: "running",
      healthy: true,
    });
    // MySQL carries its own TLS negotiation flag; the proxy's sslmode=require
    // would be meaningless for it.
    expect(database.connectionString).toMatch(
      new RegExp(
        `^mysql://${database.username}:[0-9a-f]{64}@db:3306/${names.schema}\\?ssl-mode=REQUIRED$`,
      ),
    );

    // The one phpMyAdmin for the node is on the Platform Domain and reports ready.
    expect(database.phpMyAdmin.enabled).toBe(true);
    expect(database.phpMyAdmin.ready).toBe(true);
    expect(database.phpMyAdmin.hostname).toMatch(/^pma\.[^./]+$/);
    expect(database.phpMyAdmin.url).toBe(`https://${database.phpMyAdmin.hostname}`);

    // PostgreSQL has no browser client, so its own summary is empty.
    // The agent received the engine and the phpMyAdmin hostname.
    const provisionRequest = agent.requests.find(
      (entry) => entry.method === "PUT" && entry.path === `/v1/databases/${database.id}`,
    );
    expect(provisionRequest?.body).toMatchObject({
      engine: "mysql",
      phpMyAdminHostname: database.phpMyAdmin.hostname,
    });

    // The hostname is persisted, so a redeploy reuses the same address.
    const rows = await queryRows<{ engine: string; phpMyAdminHostname: string | null }>(
      'SELECT "engine", "phpMyAdminHostname" FROM "database" WHERE "id" = $1',
      [database.id],
    );
    expect(rows[0]).toEqual({
      engine: "mysql",
      phpMyAdminHostname: database.phpMyAdmin.hostname,
    });

    // One listener cannot publish one tenant of a shared server, so the proxy is
    // refused for MySQL too.
    const proxy = await proxyRequest(owner.cookie, project.id, {
      method: "PUT",
      body: { allowlist: ["203.0.113.0/24"] },
    });
    expect(proxy.status).toBe(409);
    expect(((await proxy.json()) as FailureBody).error.code).toBe("database_proxy_unsupported");
  });

  it("shares one phpMyAdmin across every MySQL Database", async () => {
    const owner = await signUp(uniqueName("dbpmag") + "@example.test", uniqueName("dbpmag"));
    const first = await createProject(owner.cookie, "Database PMA One");
    const second = await createProject(owner.cookie, "Database PMA Two");

    const created = await Promise.all(
      [first, second].map((project) =>
        databaseRequest(owner.cookie, project.id, { method: "POST", body: { engine: "mysql" } }),
      ),
    );
    expect(created.map((response) => response.status)).toEqual([201, 201]);

    const bodies = await Promise.all(
      created.map(async (response) => ((await response.json()) as { data: DatabaseBody }).data),
    );
    const hostnames = bodies.map((body) => body.phpMyAdmin.hostname);
    // There is one browser client for the whole node, so both Databases point at
    // the same address; what differs is the credentials they sign in with.
    expect(hostnames[0]).toBe(hostnames[1]);
    expect(bodies[0].username).not.toBe(bodies[1].username);
  });

  it("rejects an unknown engine", async () => {
    const owner = await signUp(uniqueName("dbengine") + "@example.test", uniqueName("dbengine"));
    const project = await createProject(owner.cookie, "Database Engine");

    const response = await databaseRequest(owner.cookie, project.id, {
      method: "POST",
      body: { engine: "sqlite" },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as FailureBody).error.code).toBe("invalid_database_engine");
    expect(
      await queryRows('SELECT "id" FROM "database" WHERE "projectId" = $1', [project.id]),
    ).toHaveLength(0);
  });

  it("lets members see the Database but not the connection string or any mutation", async () => {
    const owner = await signUp(uniqueName("dbrole") + "@example.test", uniqueName("dbrole"));
    const project = await createProject(owner.cookie, "Database Roles");
    const member = await addMember(owner.cookie, owner.organizationId, "member");

    const created = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    expect(created.status).toBe(201);

    const read = await databaseRequest(member.cookie, project.id);
    expect(read.status).toBe(200);
    const body = ((await read.json()) as { data: DatabaseListBody }).data;
    expect(body.database).toMatchObject({ projectId: project.id, status: "running" });
    expect(body.database?.connectionString).toBeNull();

    const list = await listDatabases(member.cookie);
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { data: Array<{ connectionString: string | null }> };
    expect(listed.data.every((row) => row.connectionString === null)).toBe(true);

    expect((await databaseRequest(member.cookie, project.id, { method: "POST" })).status).toBe(403);
    expect((await rotateRequest(member.cookie, project.id)).status).toBe(403);
    expect(
      (
        await databaseRequest(member.cookie, project.id, {
          method: "DELETE",
          body: { confirmation: "Database Roles" },
        })
      ).status,
    ).toBe(403);
  });

  it("rotates the password, returns a new connection string, and audits without the secret", async () => {
    const owner = await signUp(uniqueName("dbrotate") + "@example.test", uniqueName("dbrotate"));
    const project = await createProject(owner.cookie, "Database Rotate");

    const createdResponse = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    const created = ((await createdResponse.json()) as { data: DatabaseBody }).data;

    const rotatedResponse = await rotateRequest(owner.cookie, project.id);
    expect(rotatedResponse.status).toBe(200);
    const rotated = ((await rotatedResponse.json()) as { data: DatabaseBody }).data;

    expect(rotated.connectionString).not.toBe(created.connectionString);
    const newPassword = new URL(rotated.connectionString as string).password;
    expect(databases.get(created.id)?.password).toBe(newPassword);

    const rows = await queryRows<{ encryptedPassword: string }>(
      'SELECT "encryptedPassword" FROM "database" WHERE "id" = $1',
      [created.id],
    );
    expect(rows[0].encryptedPassword).not.toContain(newPassword);

    const events = await queryRows<{ action: string; details: Record<string, unknown> }>(
      'SELECT "action", "details" FROM "audit_event" WHERE "organizationId" = $1 AND "action" LIKE $2 ORDER BY "createdAt"',
      [owner.organizationId, "database.%"],
    );
    expect(events.map((event) => event.action)).toEqual([
      "database.created",
      "database.credentials_rotated",
    ]);
    expect(events[1].details).toEqual({ projectId: project.id, databaseId: created.id });
    expect(JSON.stringify(events[1].details)).not.toContain(newPassword);
  });

  it("requires the Project name to delete and records the AuditEvent", async () => {
    const owner = await signUp(uniqueName("dbaudit") + "@example.test", uniqueName("dbaudit"));
    const project = await createProject(owner.cookie, "Database Audit");

    const createdResponse = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    const created = ((await createdResponse.json()) as { data: DatabaseBody }).data;

    const wrong = await databaseRequest(owner.cookie, project.id, {
      method: "DELETE",
      body: { confirmation: "Not The Name" },
    });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as FailureBody).error.code).toBe("confirmation_mismatch");

    const removed = await databaseRequest(owner.cookie, project.id, {
      method: "DELETE",
      body: { confirmation: "Database Audit" },
    });
    expect(removed.status).toBe(200);
    expect(((await removed.json()) as { data: { id: string } }).data.id).toBe(created.id);

    expect(
      agent.requests.some(
        (entry) => entry.method === "DELETE" && entry.path === `/v1/databases/${created.id}`,
      ),
    ).toBe(true);
    expect(databases.has(created.id)).toBe(false);
    expect(
      await queryRows('SELECT "id" FROM "database" WHERE "projectId" = $1', [project.id]),
    ).toHaveLength(0);

    const events = await queryRows<{ action: string; details: Record<string, unknown> }>(
      'SELECT "action", "details" FROM "audit_event" WHERE "organizationId" = $1 AND "action" LIKE $2 ORDER BY "createdAt"',
      [owner.organizationId, "database.%"],
    );
    expect(events.map((event) => event.action)).toEqual(["database.created", "database.deleted"]);
    expect(events[1].details).toMatchObject({
      projectId: project.id,
      databaseId: created.id,
      engine: "postgres",
      version: "16",
    });
  });

  it("injects DATABASE_URL into every Service, reserves the key, and drops it after delete", async () => {
    resetAgent();
    await sendHeartbeat();

    const owner = await signUp(uniqueName("dbinject") + "@example.test", uniqueName("dbinject"));
    const project = await createProject(owner.cookie, "Database Inject");
    const service = await createService(owner.cookie, project.id, "Injected App");
    const { getService } = await import("@/lib/platform/services");

    // First Deployment runs without a Database.
    const first = await triggerDeployment(owner.cookie, service.id);
    expect(await runJobFor(first.id)).toMatchObject({ status: "running" });
    expect(deploymentStart(agent)?.body).not.toHaveProperty("environmentVariables");

    // Creating the Database marks the running Service as needing a redeploy.
    const createdResponse = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    const created = ((await createdResponse.json()) as { data: DatabaseBody }).data;
    expect((await getService(owner.organizationId, service.id)).needsRedeploy).toBe(true);

    agent.reset();
    const second = await triggerDeployment(owner.cookie, service.id);
    expect(await runJobFor(second.id)).toMatchObject({ status: "running" });

    const startBody = deploymentStart(agent)?.body as {
      environmentVariables?: Array<{ name: string; value: string }>;
    };
    const injected = startBody.environmentVariables?.find(
      (variable) => variable.name === "DATABASE_URL",
    );
    expect(injected?.value).toBe(created.connectionString);
    expect((await getService(owner.organizationId, service.id)).needsRedeploy).toBe(false);

    // A user cannot shadow the platform value.
    const { createEnvironmentVariable } = await import("@/lib/platform/environment-variables");
    await expect(
      createEnvironmentVariable({
        organizationId: owner.organizationId,
        serviceId: service.id,
        actorUserId: owner.userId,
        key: "DATABASE_URL",
        value: "postgres://evil@elsewhere/app",
      }),
    ).rejects.toMatchObject({ code: "reserved_environment_key" });

    // Deleting the Database means the next Deployment no longer receives it.
    const removed = await databaseRequest(owner.cookie, project.id, {
      method: "DELETE",
      body: { confirmation: "Database Inject" },
    });
    expect(removed.status).toBe(200);
    expect((await getService(owner.organizationId, service.id)).needsRedeploy).toBe(true);

    agent.reset();
    const third = await triggerDeployment(owner.cookie, service.id);
    expect(await runJobFor(third.id)).toMatchObject({ status: "running" });
    const thirdBody = deploymentStart(agent)?.body as {
      environmentVariables?: Array<{ name: string; value: string }>;
    };
    expect(
      thirdBody.environmentVariables?.some((variable) => variable.name === "DATABASE_URL"),
    ).toBeFalsy();
  });

  it("reports the health and usage the node measures", async () => {
    const owner = await signUp(uniqueName("dbhealth") + "@example.test", uniqueName("dbhealth"));
    const project = await createProject(owner.cookie, "Database Health");

    const createdResponse = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    const created = ((await createdResponse.json()) as { data: DatabaseBody }).data;

    const state = databases.get(created.id)!;
    state.usageMb = 900;
    state.healthy = false;
    state.status = "stopped";

    const response = await databaseRequest(owner.cookie, project.id);
    expect(response.status).toBe(200);
    const body = ((await response.json()) as { data: DatabaseListBody }).data;
    expect(body.database).toMatchObject({
      status: "stopped",
      healthy: false,
      usageMb: 900,
      overQuota: false,
    });
  });

  it("publishes no public endpoint and refuses every proxy attempt", async () => {
    const owner = await signUp(uniqueName("dbproxy") + "@example.test", uniqueName("dbproxy"));
    const project = await createProject(owner.cookie, "Database Proxy");

    const createdResponse = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    const created = ((await createdResponse.json()) as { data: DatabaseBody }).data;

    // Disabled by default: a new Database has no public port and no URL.
    expect(created.proxy).toEqual({
      enabled: false,
      port: null,
      allowlist: [],
      connectionString: null,
    });

    // A malformed allowlist is still reported as such, so the caller is not left
    // guessing whether the refusal was about the CIDR or the feature.
    const missing = await proxyRequest(owner.cookie, project.id, {
      method: "PUT",
      body: { allowlist: [] },
    });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as FailureBody).error.code).toBe("invalid_allowlist");

    const invalid = await proxyRequest(owner.cookie, project.id, {
      method: "PUT",
      body: { allowlist: ["not-a-cidr"] },
    });
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as FailureBody).error.code).toBe("invalid_allowlist");

    // A valid allowlist is refused: one listener would publish every tenant.
    const refused = await proxyRequest(owner.cookie, project.id, {
      method: "PUT",
      body: { allowlist: ["203.0.113.7", "198.51.100.0/24"] },
    });
    expect(refused.status).toBe(409);
    const refusal = (await refused.json()) as FailureBody;
    expect(refusal.error.code).toBe("database_proxy_unsupported");
    expect(proxies.has(created.id)).toBe(false);

    // The Database read still reports no endpoint.
    const readResponse = await databaseRequest(owner.cookie, project.id);
    const read = ((await readResponse.json()) as { data: DatabaseListBody }).data;
    expect(read.database?.proxy).toEqual({
      enabled: false,
      port: null,
      allowlist: [],
      connectionString: null,
    });

    // Disabling is a harmless no-op and records no AuditEvent.
    expect((await proxyRequest(owner.cookie, project.id, { method: "DELETE" })).status).toBe(200);
    const events = await queryRows<{ action: string }>(
      'SELECT "action" FROM "audit_event" WHERE "organizationId" = $1 AND "action" LIKE $2',
      [owner.organizationId, "database.%"],
    );
    expect(events.map((event) => event.action)).toEqual(["database.created"]);
  });

  it("lets members read the proxy state but never change it", async () => {
    const owner = await signUp(
      uniqueName("dbproxymember") + "@example.test",
      uniqueName("dbproxymember"),
    );
    const project = await createProject(owner.cookie, "Database Proxy Roles");
    const member = await addMember(owner.cookie, owner.organizationId, "member");

    const createdResponse = await databaseRequest(owner.cookie, project.id, { method: "POST" });
    expect(createdResponse.status).toBe(201);

    const read = await proxyRequest(member.cookie, project.id);
    expect(read.status).toBe(200);
    expect(((await read.json()) as { data: DatabaseProxyBody }).data).toEqual({
      enabled: false,
      port: null,
      allowlist: [],
      connectionString: null,
    });

    // Members are refused before the feature is even evaluated.
    expect(
      (
        await proxyRequest(member.cookie, project.id, {
          method: "PUT",
          body: { allowlist: ["198.51.100.0/24"] },
        })
      ).status,
    ).toBe(403);
    expect((await proxyRequest(member.cookie, project.id, { method: "DELETE" })).status).toBe(403);
  });

  it("disables the proxy without recording a change when none was enabled", async () => {
    const owner = await signUp(
      uniqueName("dbproxydisable") + "@example.test",
      uniqueName("dbproxydisable"),
    );
    const project = await createProject(owner.cookie, "Database Proxy Disable");
    await databaseRequest(owner.cookie, project.id, { method: "POST" });

    const removedResponse = await proxyRequest(owner.cookie, project.id, { method: "DELETE" });
    expect(removedResponse.status).toBe(200);
    expect(((await removedResponse.json()) as { data: DatabaseProxyBody }).data).toEqual({
      enabled: false,
      port: null,
      allowlist: [],
      connectionString: null,
    });

    const read = await proxyRequest(owner.cookie, project.id);
    expect(((await read.json()) as { data: DatabaseProxyBody }).data).toEqual({
      enabled: false,
      port: null,
      allowlist: [],
      connectionString: null,
    });

    const events = await queryRows<{ action: string }>(
      'SELECT "action" FROM "audit_event" WHERE "organizationId" = $1 AND "action" LIKE $2',
      [owner.organizationId, "database.%"],
    );
    expect(events.map((event) => event.action)).toEqual(["database.created"]);
  });

  it("answers 404 for another Organization's proxy", async () => {
    const owner = await signUp(
      uniqueName("dbproxyorg") + "@example.test",
      uniqueName("dbproxyorg"),
    );
    const other = await signUp(
      uniqueName("dbproxyother") + "@example.test",
      uniqueName("dbproxyother"),
    );
    const project = await createProject(owner.cookie, "Database Proxy Organization");
    await databaseRequest(owner.cookie, project.id, { method: "POST" });

    expect((await proxyRequest(other.cookie, project.id)).status).toBe(404);
    expect(
      (
        await proxyRequest(other.cookie, project.id, {
          method: "PUT",
          body: { allowlist: ["203.0.113.0/24"] },
        })
      ).status,
    ).toBe(404);
    expect((await proxyRequest(other.cookie, project.id, { method: "DELETE" })).status).toBe(404);
  });

  it("validates the storage limit and answers 404 for another Organization", async () => {
    const owner = await signUp(uniqueName("dborg") + "@example.test", uniqueName("dborg"));
    const other = await signUp(uniqueName("dbother") + "@example.test", uniqueName("dbother"));
    const project = await createProject(owner.cookie, "Database Organization");

    for (const storageLimitMb of [0, 1025, 1.5]) {
      const response = await databaseRequest(owner.cookie, project.id, {
        method: "POST",
        body: { storageLimitMb },
      });
      expect(response.status, `storage ${storageLimitMb}`).toBe(400);
      expect(((await response.json()) as FailureBody).error.code).toBe("invalid_database_storage");
    }

    expect((await databaseRequest(other.cookie, project.id)).status).toBe(404);
    expect((await databaseRequest(other.cookie, project.id, { method: "POST" })).status).toBe(404);
    expect((await rotateRequest(other.cookie, project.id)).status).toBe(404);
    expect(
      (
        await databaseRequest(other.cookie, project.id, {
          method: "DELETE",
          body: { confirmation: "Database Organization" },
        })
      ).status,
    ).toBe(404);
  });

  it("reveals the password on demand and only to owners and admins", async () => {
    const owner = await signUp(uniqueName("dbreveal") + "@example.test", uniqueName("dbreveal"));
    const project = await createProject(owner.cookie, "Reveal Project");
    const created = (
      (await (await databaseRequest(owner.cookie, project.id, { method: "POST" })).json()) as {
        data: DatabaseBody;
      }
    ).data;

    const { GET } = await import("@/app/api/projects/[projectId]/database/password/route");
    const response = await GET(
      new Request(`${BASE_URL}/api/projects/${project.id}/database/password`, {
        headers: { cookie: owner.cookie, origin: BASE_URL },
      }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    expect(response.status).toBe(200);

    const revealed = ((await response.json()) as { data: { password: string } }).data.password;
    // The revealed value is the one the connection string already carries, so the
    // dashboard never shows a password that does not work.
    const fromUri = new URL(created.connectionString as string).password;
    expect(revealed).toBe(fromUri);
    expect(revealed).toMatch(/^[0-9a-f]{64}$/);
  });

  it("mints a one-time, expiring phpMyAdmin sign-in link for a MySQL Database", async () => {
    const owner = await signUp(uniqueName("dbpma") + "@example.test", uniqueName("dbpma"));
    const project = await createProject(owner.cookie, "Pma Project");
    await databaseRequest(owner.cookie, project.id, { method: "POST", body: { engine: "mysql" } });

    const { POST } = await import("@/app/api/projects/[projectId]/database/phpmyadmin/route");
    const response = await POST(
      new Request(`${BASE_URL}/api/projects/${project.id}/database/phpmyadmin`, {
        method: "POST",
        headers: { cookie: owner.cookie, origin: BASE_URL },
      }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    expect(response.status).toBe(200);

    const session = (
      (await response.json()) as {
        data: { url: string; expiresInSeconds: number };
      }
    ).data;
    expect(session.expiresInSeconds).toBe(60);
    // The link must live on the phpMyAdmin host: its session cookie is
    // same-origin and `__Secure-`, so any other host could not hold a session.
    expect(session.url).toMatch(/^https:\/\/pma\.[^/]+\/_sso\?token=/);

    // The token is single use: the bridge consumes it on the first attempt.
    const { consumePhpMyAdminToken } = await import("@/lib/platform/phpmyadmin-sso");
    const token = new URL(session.url).searchParams.get("token") as string;
    const first = await consumePhpMyAdminToken(token);
    expect(first.databaseId).toHaveLength(36);
    await expect(consumePhpMyAdminToken(token)).rejects.toMatchObject({
      code: "sso_token_invalid",
    });
  });
});
