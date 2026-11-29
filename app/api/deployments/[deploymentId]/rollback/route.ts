import { apiData, withOrg } from "@/lib/platform/api";
import { rollbackDeployment } from "@/lib/platform/deployments";

/**
 * Rolls a Service back to an image an earlier Deployment already built. Unlike a
 * redeploy this does not rebuild: the stored image is started and has to pass
 * the same health check, so rolling back to a broken image leaves the live
 * version serving. Only `owner` and `admin` may change what a Service runs.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/deployments/[deploymentId]/rollback">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { deploymentId } = await context.params;

    const rolledBack = await rollbackDeployment({
      organizationId: actor.organizationId,
      deploymentId,
      userId: actor.userId,
    });

    return apiData(rolledBack.deployment, 201);
  });
}
