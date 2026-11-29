import { apiData, withOrg } from "@/lib/platform/api";
import { cancelDeployment } from "@/lib/platform/deployments";

/**
 * Cancels a Deployment that is still queued or building. Only `owner` and `admin`
 * may cancel, because stopping someone else's deployment is a management action.
 * The response reports what the Node Agent actually cleaned up, so the dashboard
 * can tell the user whether a container or image was removed.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/deployments/[deploymentId]/cancel">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { deploymentId } = await context.params;

    const cancelled = await cancelDeployment({
      organizationId: actor.organizationId,
      deploymentId,
      userId: actor.userId,
    });

    return apiData({ deployment: cancelled.deployment, aborted: cancelled.aborted });
  });
}
