import { apiData, withOrg } from "@/lib/platform/api";
import { listDeployments, triggerDeployment } from "@/lib/platform/deployments";

export async function GET(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/deployments">,
) {
  return withOrg(request, "use", async (actor) => {
    const { serviceId } = await context.params;
    return apiData(await listDeployments(actor.organizationId, serviceId));
  });
}

/**
 * Triggers a Deployment. Members may deploy too, as the spec allows, but the
 * AuditEvent still records who did it.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/deployments">,
) {
  return withOrg(request, "use", async (actor) => {
    const { serviceId } = await context.params;
    const triggered = await triggerDeployment({
      organizationId: actor.organizationId,
      serviceId,
      userId: actor.userId,
    });

    return apiData(triggered.deployment, 201);
  });
}
