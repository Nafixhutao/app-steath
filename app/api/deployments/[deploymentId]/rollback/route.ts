import { apiData, withOrg } from "@/lib/platform/api";
import { recordAudit } from "@/lib/platform/audit";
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
  return withOrg(request, ["owner", "admin"], async (actor) => {
    const { deploymentId } = await context.params;

    const rolledBack = await rollbackDeployment({
      organizationId: actor.organizationId,
      deploymentId,
      userId: actor.userId,
    });

    await recordAudit("deployment.rollback", actor.organizationId, actor.userId, undefined, {
      serviceId: rolledBack.service.id,
      deploymentId: rolledBack.deployment.id,
      rolledBackFrom: deploymentId,
    });

    return apiData(rolledBack.deployment, 201);
  });
}
