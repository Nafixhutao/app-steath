import { apiData, withOrg } from "@/lib/platform/api";
import { rotateProjectDatabaseCredentials } from "@/lib/platform/databases";

/**
 * Replaces the Database password inside the running cluster. The AuditEvent
 * records that a rotation happened, never the new value.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/database/rotate">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { projectId } = await context.params;
    const rotated = await rotateProjectDatabaseCredentials({
      organizationId: actor.organizationId,
      projectId,
      actorUserId: actor.userId,
    });

    return apiData(rotated);
  });
}
