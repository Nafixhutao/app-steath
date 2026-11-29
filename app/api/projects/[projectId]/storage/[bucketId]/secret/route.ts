import { apiData, withOrg } from "@/lib/platform/api";
import { revealProjectStorageBucketSecret } from "@/lib/platform/storage";

/**
 * Reveals a Bucket's Secret Key on demand, only for owners and admins. The
 * audit event records that a reveal happened, never the value itself.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/storage/[bucketId]/secret">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { projectId, bucketId } = await context.params;
    const secret = await revealProjectStorageBucketSecret({
      organizationId: actor.organizationId,
      projectId,
      bucketId,
      actorUserId: actor.userId,
    });

    return apiData(secret);
  });
}
