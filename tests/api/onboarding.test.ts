import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareTestDatabase } from "../helpers/database";

const BASE_URL = "http://localhost:3000";
const PASSWORD = "password-12345";
const RUN_ID = Math.random().toString(36).slice(2, 8);

function uniqueName(base: string): string {
  return `${base}${RUN_ID}`;
}

type Auth = (typeof import("@/lib/auth"))["auth"];

let auth: Auth;

beforeAll(async () => {
  await prepareTestDatabase();
  process.env.BETTER_AUTH_URL = BASE_URL;
  process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long";

  ({ auth } = await import("@/lib/auth"));
});

type Session = {
  activeOrganizationId?: string | null;
};

type SignUpResult = {
  cookie: string;
  userId: string;
  organizationId: string;
};

async function signUpUser(
  email: string,
  username: string,
): Promise<{ cookie: string; userId: string }> {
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

  return { cookie, userId: body.user.id };
}

async function signUp(email: string, username: string): Promise<SignUpResult> {
  const user = await signUpUser(email, username);
  const session = await getSession(user.cookie);

  expect(session.session.activeOrganizationId).toBeTruthy();

  return {
    ...user,
    organizationId: session.session.activeOrganizationId as string,
  };
}

async function getSession(cookie: string): Promise<{ session: Session; user: { id: string } }> {
  const response = await auth.handler(
    new Request(`${BASE_URL}/api/auth/get-session`, {
      headers: { cookie, origin: BASE_URL },
    }),
  );

  expect(response.status).toBe(200);

  return (await response.json()) as { session: Session; user: { id: string } };
}

async function organizationRequest(
  cookie: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth/organization/${path}`, {
      method: init.method ?? "GET",
      headers: {
        cookie,
        origin: BASE_URL,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
  );
}

async function countRows(query: string, values: unknown[]): Promise<number> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  try {
    const result = await client.query<{ count: string }>(query, values);
    return Number(result.rows[0]?.count ?? 0);
  } finally {
    await client.end();
  }
}

describe("Organization-first onboarding", () => {
  it("creates a personal Organization and owner membership during signup", async () => {
    const username = uniqueName("ownera");
    const signup = await signUp(`${username}@example.test`, username);
    const organizations = await countRows('SELECT count(*) FROM "organization" WHERE "id" = $1', [
      signup.organizationId,
    ]);
    const owners = await countRows(
      'SELECT count(*) FROM "member" WHERE "organizationId" = $1 AND "userId" = $2 AND "role" = $3',
      [signup.organizationId, signup.userId, "owner"],
    );

    expect(organizations).toBe(1);
    expect(owners).toBe(1);

    const org = await organizationRequest(signup.cookie, "get-full-organization");
    expect(org.status).toBe(200);
    await expect(org.json()).resolves.toMatchObject({
      name: expect.stringContaining(username),
    });
  });

  it("gives a Platform Admin no personal Organization and lands them in /admin", async () => {
    const username = uniqueName("platformadmin");
    const email = `${username}@example.test`;
    process.env.PLATFORM_ADMIN_EMAILS = email;

    try {
      const signup = await signUpUser(email, username);
      const session = await getSession(signup.cookie);

      expect(session.session.activeOrganizationId ?? null).toBeNull();

      const memberships = await countRows('SELECT count(*) FROM "member" WHERE "userId" = $1', [
        signup.userId,
      ]);
      const flagged = await countRows(
        'SELECT count(*) FROM "user" WHERE "id" = $1 AND "platformAdmin"',
        [signup.userId],
      );
      expect(memberships).toBe(0);
      expect(flagged).toBe(1);

      const { identityOf, landingPath } = await import("@/lib/identity");
      const identity = identityOf({ id: signup.userId, email });
      expect(identity.kind).toBe("platformAdmin");
      expect(landingPath(identity, "/dashboard")).toBe("/admin");
    } finally {
      process.env.PLATFORM_ADMIN_EMAILS = "";
    }
  });

  it("lets a User create another Organization and switch the active one", async () => {
    const signup = await signUp(uniqueName("ownerb") + "@example.test", uniqueName("ownerb"));
    const created = await organizationRequest(signup.cookie, "create", {
      method: "POST",
      body: { name: "Second Organization", slug: uniqueName("second-organization") },
    });

    expect(created.status).toBe(200);
    const second = (await created.json()) as { id: string };
    let session = await getSession(signup.cookie);
    expect(session.session.activeOrganizationId).toBe(second.id);

    const switched = await organizationRequest(signup.cookie, "set-active", {
      method: "POST",
      body: { organizationId: signup.organizationId },
    });

    expect(switched.status).toBe(200);
    session = await getSession(signup.cookie);
    expect(session.session.activeOrganizationId).toBe(signup.organizationId);
  });

  it("does not let a User read or activate another User's Organization", async () => {
    const organizationA = await signUp(uniqueName("orga") + "@example.test", uniqueName("orga"));
    const organizationB = await signUp(uniqueName("orgb") + "@example.test", uniqueName("orgb"));

    const foreignRead = await organizationRequest(
      organizationB.cookie,
      `get-full-organization?organizationId=${organizationA.organizationId}`,
    );
    expect(foreignRead.status).toBe(403);

    const foreignSwitch = await organizationRequest(organizationB.cookie, "set-active", {
      method: "POST",
      body: { organizationId: organizationA.organizationId },
    });
    expect(foreignSwitch.status).toBe(403);

    const listed = await organizationRequest(organizationB.cookie, "list");
    expect(listed.status).toBe(200);

    const organizations = (await listed.json()) as Array<{ id: string }>;
    expect(organizations.map((organization) => organization.id)).toEqual([
      organizationB.organizationId,
    ]);
  });

  it("provides only a verified active Organization context to resource handlers", async () => {
    const signup = await signUp(uniqueName("guarduser") + "@example.test", uniqueName("guarduser"));
    const { requireActiveOrganization } = await import("@/lib/platform/organization");
    const context = await requireActiveOrganization(
      new Headers({ cookie: signup.cookie, origin: BASE_URL }),
    );

    expect(context).toMatchObject({
      userId: signup.userId,
      organizationId: signup.organizationId,
      role: "owner",
    });

    await expect(
      requireActiveOrganization(new Headers({ origin: BASE_URL })),
    ).rejects.toMatchObject({
      name: "OrganizationAccessError",
      status: 401,
    });
  });
});
