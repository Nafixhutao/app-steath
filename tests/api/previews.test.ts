import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareTestDatabase } from "../helpers/database";

const BASE_URL = "http://localhost:3000";
const PASSWORD = "password-12345";
const RUN_ID = Math.random().toString(36).slice(2, 8);
const AGENT_TOKEN = "test-agent-token";

function uniqueName(base: string): string {
  return `${base}${RUN_ID}`;
}

type Auth = (typeof import("@/lib/auth"))["auth"];

let auth: Auth;

/**
 * A fake Node Agent that answers the one lifecycle call the expiry pass makes.
 * Creating a Preview only queues a Deployment, so no Build is needed here.
 */
type FakeAgent = {
  server: Server;
  baseUrl: string;
  stops: string[];
};

async function startFakeAgent(): Promise<FakeAgent> {
  const agent: FakeAgent = { server: createServer(() => undefined), baseUrl: "", stops: [] };

  agent.server = createServer((request, response) => {
    void handleAgentRequest(agent, request, response);
  });

  await new Promise<void>((resolve) => {
    agent.server.listen(0, "127.0.0.1", resolve);
  });

  const address = agent.server.address() as AddressInfo;
  agent.baseUrl = `http://127.0.0.1:${address.port}`;

  return agent;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handleAgentRequest(
  agent: FakeAgent,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const url = new URL(request.url ?? "/", "http://agent.test");
  await readBody(request);

  if (request.headers.authorization !== `Bearer ${AGENT_TOKEN}`) {
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }

  // POST /v1/services/{id}/stop
  if (request.method === "POST" && /^\/v1\/services\/[^/]+\/stop$/.test(url.pathname)) {
    const serviceId = decodeURIComponent(url.pathname.split("/")[3] as string);
    agent.stops.push(serviceId);

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ serviceId, status: "stopped" }));
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "not found" }));
}

let agent: FakeAgent;

beforeAll(async () => {
  await prepareTestDatabase();
  process.env.BETTER_AUTH_URL = BASE_URL;
  process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long";
  process.env.ENV_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
  process.env.AGENT_TOKEN = AGENT_TOKEN;

  agent = await startFakeAgent();
  process.env.AGENT_BASE_URL = agent.baseUrl;
  process.env.AGENT_NAME = "test-node";

  ({ auth } = await import("@/lib/auth"));
});

afterAll(async () => {
  if (agent) {
    await new Promise<void>((resolve) => agent.server.close(() => resolve()));
  }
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

  return { cookie, userId: body.user.id, organizationId: sessionBody.session.activeOrganizationId };
}

type FailureBody = { error: { code: string; message: string } };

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

async function sendHeartbeat(): Promise<void> {
  const { POST } = await import("@/app/api/nodes/heartbeat/route");
  const response = await POST(
    new Request(`${BASE_URL}/api/nodes/heartbeat`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${AGENT_TOKEN}` },
      body: JSON.stringify({
        capacity: { dockerVersion: "29.9.2", buildkitAvailable: true, cpuCount: 4, memoryMb: 8192 },
      }),
    }),
  );
  expect(response.status).toBe(200);
}

async function createProject(cookie: string, name: string): Promise<{ id: string }> {
  const { POST } = await import("@/app/api/projects/route");
  const response = await POST(
    new Request(`${BASE_URL}/api/projects`, {
      method: "POST",
      headers: { cookie, origin: BASE_URL, "content-type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data;
}

type ServiceBody = {
  id: string;
  name: string;
  branch: string;
  status: string;
  platformHostname: string;
  previewOfServiceId: string | null;
  previewExpiresAt: string | null;
};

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

async function previewsRequest(
  cookie: string,
  serviceId: string,
  init: { method?: string; body?: Record<string, unknown> } = {},
): Promise<Response> {
  const { GET, POST } = await import("@/app/api/services/[serviceId]/previews/route");
  const request = new Request(`${BASE_URL}/api/services/${serviceId}/previews`, {
    method: init.method ?? "GET",
    headers: {
      cookie,
      origin: BASE_URL,
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });

  return init.method === "POST"
    ? POST(request, { params: Promise.resolve({ serviceId }) })
    : GET(request, { params: Promise.resolve({ serviceId }) });
}

describe("Preview environments", () => {
  it("creates a Preview with its own hostname, TTL, Variables, and Deployment", async () => {
    await sendHeartbeat();

    const owner = await signUp(uniqueName("prevowner") + "@example.test", uniqueName("prevowner"));
    const project = await createProject(owner.cookie, "Preview Project");
    const service = await createService(owner.cookie, project.id, "Preview Parent");

    const { POST: createVariable } =
      await import("@/app/api/services/[serviceId]/environment-variables/route");
    const variable = await createVariable(
      new Request(`${BASE_URL}/api/services/${service.id}/environment-variables`, {
        method: "POST",
        headers: { cookie: owner.cookie, origin: BASE_URL, "content-type": "application/json" },
        body: JSON.stringify({ key: "SHARED_TOKEN", value: "preview-secret-value" }),
      }),
      { params: Promise.resolve({ serviceId: service.id }) },
    );
    expect(variable.status).toBe(201);

    const before = Date.now();
    const response = await previewsRequest(owner.cookie, service.id, {
      method: "POST",
      body: { branch: "feature/login", ttlHours: 6 },
    });
    expect(response.status).toBe(201);

    const created = (
      (await response.json()) as {
        data: {
          preview: ServiceBody & { url: string };
          deployment: { id: string; status: string; serviceId: string };
        };
      }
    ).data;

    expect(created.preview.previewOfServiceId).toBe(service.id);
    expect(created.preview.branch).toBe("feature/login");
    expect(created.preview.name).toBe("Preview Parent (feature/login)");
    expect(created.preview.platformHostname).not.toBe(service.platformHostname);
    expect(created.deployment.status).toBe("queued");
    expect(created.deployment.serviceId).toBe(created.preview.id);

    const expiresAt = new Date(created.preview.previewExpiresAt ?? "").getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 5.9 * 60 * 60 * 1_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 6 * 60 * 60 * 1_000);

    // The sealed ciphertext is copied, so the Preview resolves the same value
    // without any plaintext round trip in the Control Plane.
    const copied = await queryRows<{ valueCiphertext: string }>(
      `SELECT "valueCiphertext" FROM "environment_variable"
       WHERE "serviceId" = $1 AND "key" = 'SHARED_TOKEN'`,
      [created.preview.id],
    );
    const parent = await queryRows<{ valueCiphertext: string }>(
      `SELECT "valueCiphertext" FROM "environment_variable"
       WHERE "serviceId" = $1 AND "key" = 'SHARED_TOKEN'`,
      [service.id],
    );
    expect(copied.map((row) => row.valueCiphertext)).toEqual(
      parent.map((row) => row.valueCiphertext),
    );

    const list = await previewsRequest(owner.cookie, service.id);
    expect(list.status).toBe(200);
    const previews = ((await list.json()) as { data: ServiceBody[] }).data;
    expect(previews.map((preview) => preview.id)).toEqual([created.preview.id]);

    // A Preview is not a normal Service: the Project list must not show it.
    const { GET: listServices } = await import("@/app/api/projects/[projectId]/services/route");
    const services = await listServices(
      new Request(`${BASE_URL}/api/projects/${project.id}/services`, {
        headers: { cookie: owner.cookie, origin: BASE_URL },
      }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    const serviceList = ((await services.json()) as { data: ServiceBody[] }).data;
    expect(serviceList.map((row) => row.id)).toEqual([service.id]);

    // And it does not take a Service Quota slot: the Project is already at its
    // two-Service limit, yet the Preview was created and a third real Service
    // is still refused.
    const second = await createService(owner.cookie, project.id, "Preview Parent Two");
    expect(second.id).toBeTruthy();

    const third = await createServiceRequest(owner.cookie, project.id, "Preview Parent Three");
    expect(third.status).toBe(409);
  });

  it("refuses a Preview of a Preview and an unknown Service", async () => {
    await sendHeartbeat();

    const owner = await signUp(uniqueName("prevbad") + "@example.test", uniqueName("prevbad"));
    const project = await createProject(owner.cookie, "Preview Bad");
    const service = await createService(owner.cookie, project.id, "Bad Preview Parent");

    const first = await previewsRequest(owner.cookie, service.id, {
      method: "POST",
      body: { branch: "preview/one", ttlHours: 2 },
    });
    expect(first.status).toBe(201);
    const preview = ((await first.json()) as { data: { preview: ServiceBody } }).data.preview;

    const nested = await previewsRequest(owner.cookie, preview.id, {
      method: "POST",
      body: { branch: "preview/two" },
    });
    expect(nested.status).toBe(400);
    expect(((await nested.json()) as FailureBody).error.code).toBe("preview_of_preview");

    const missing = await previewsRequest(owner.cookie, "does-not-exist", {
      method: "POST",
      body: { branch: "preview/three" },
    });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as FailureBody).error.code).toBe("service_not_found");

    const invalidTtl = await previewsRequest(owner.cookie, service.id, {
      method: "POST",
      body: { ttlHours: 0 },
    });
    expect(invalidTtl.status).toBe(400);
    expect(((await invalidTtl.json()) as FailureBody).error.code).toBe("invalid_preview_ttl");
  });

  it("stops a Preview when its lifetime ends", async () => {
    await sendHeartbeat();

    const owner = await signUp(uniqueName("prevexp") + "@example.test", uniqueName("prevexp"));
    const project = await createProject(owner.cookie, "Preview Expiry");
    const service = await createService(owner.cookie, project.id, "Expiring Parent");

    const response = await previewsRequest(owner.cookie, service.id, {
      method: "POST",
      body: { branch: "preview/expiring", ttlHours: 1 },
    });
    expect(response.status).toBe(201);
    const preview = ((await response.json()) as { data: { preview: ServiceBody } }).data.preview;

    await queryRows(
      'UPDATE "service" SET "previewExpiresAt" = now() - interval \'1 minute\' WHERE "id" = $1',
      [preview.id],
    );

    const { expirePreviews } = await import("@/lib/platform/previews");
    const stopped = await expirePreviews();
    expect(stopped).toBe(1);
    expect(agent.stops).toContain(preview.id);

    const rows = await queryRows<{ status: string }>(
      'SELECT "status" FROM "service" WHERE "id" = $1',
      [preview.id],
    );
    expect(rows[0].status).toBe("stopped");

    // A second pass finds nothing to do, so the expiry is idempotent.
    expect(await expirePreviews()).toBe(0);
  });
});

/** Sends the Service create request that the Quota test expects to be refused. */
async function createServiceRequest(
  cookie: string,
  projectId: string,
  name: string,
): Promise<Response> {
  const { POST } = await import("@/app/api/projects/[projectId]/services/route");
  return POST(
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
}
