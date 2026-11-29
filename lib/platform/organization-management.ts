import { pool } from "./db.ts";
import { OrganizationAccessError, requireActiveOrganization } from "@/lib/platform/organization";
import { recordPlatformAudit } from "./audit.ts";

export async function requireOrganizationRole(headers: Headers, allowed: string[]) {
  const organization = await requireActiveOrganization(headers);
  // Better Auth stores multiple roles as a comma-separated string. An exact
  // string match would deny "admin,member" even though it includes "admin".
  const roles = organization.role.split(",").map((role) => role.trim());
  if (!roles.some((role) => allowed.includes(role))) {
    throw new OrganizationAccessError(403, "Insufficient Organization role");
  }
  return organization;
}

export async function listOrganizationMembers(organizationId: string) {
  const result = await pool.query(
    `SELECT m."id", m."userId", m."role", m."createdAt", u."name", u."email"
     FROM "member" m JOIN "user" u ON u."id" = m."userId"
     WHERE m."organizationId" = $1 ORDER BY m."createdAt", u."email"`,
    [organizationId],
  );
  return result.rows;
}

export async function listOrganizationInvitations(organizationId: string) {
  const result = await pool.query(
    `SELECT i."id", i."email", i."role", i."status", i."expiresAt", i."createdAt", u."name" AS "inviterName"
     FROM "invitation" i JOIN "user" u ON u."id" = i."inviterId"
     WHERE i."organizationId" = $1 AND i."status" = 'pending'
     ORDER BY i."createdAt" DESC`,
    [organizationId],
  );
  return result.rows;
}

export async function deleteOrganizationWithConfirmation(input: {
  organizationId: string;
  actorUserId: string;
  name: string;
}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const membership = await client.query<{ role: string }>(
      'SELECT "role" FROM "member" WHERE "organizationId" = $1 AND "userId" = $2 FOR UPDATE',
      [input.organizationId, input.actorUserId],
    );
    if (!membership.rows[0]?.role.split(",").includes("owner")) {
      await client.query("ROLLBACK");
      return false;
    }
    const organization = await client.query<{ name: string }>(
      'SELECT "name" FROM "organization" WHERE "id" = $1 FOR UPDATE',
      [input.organizationId],
    );
    if (organization.rows[0]?.name !== input.name) {
      await client.query("ROLLBACK");
      return false;
    }

    await client.query("SELECT set_config('platform.allow_owner_removal', 'true', true)");
    await client.query(
      'UPDATE "session" SET "activeOrganizationId" = NULL WHERE "activeOrganizationId" = $1',
      [input.organizationId],
    );
    await client.query('DELETE FROM "invitation" WHERE "organizationId" = $1', [
      input.organizationId,
    ]);
    await client.query('DELETE FROM "member" WHERE "organizationId" = $1', [input.organizationId]);
    await client.query('DELETE FROM "organization" WHERE "id" = $1', [input.organizationId]);
    await client.query("COMMIT");
    // The Organization row is gone, so its audit trail cascades with it. Keep
    // one platform-scoped record of who deleted it and what it was called.
    await recordPlatformAudit("platform.organization_deleted", input.actorUserId, {
      organizationId: input.organizationId,
      name: organization.rows[0].name,
    });
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
