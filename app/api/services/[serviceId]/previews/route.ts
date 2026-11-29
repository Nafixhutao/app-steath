import { apiData, readJson, withOrg } from "@/lib/platform/api";
import { launchPreview, listPreviews } from "@/lib/platform/previews";

/**
 * Preview environments of one Service. A Preview is a Service row with its own
 * Platform Subdomain, so the dashboard can open it like any other Service; this
 * route is only the create/list pair the parent page needs.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/previews">,
) {
  return withOrg(request, "use", async (actor) => {
    const { serviceId } = await context.params;
    return apiData(await listPreviews(actor.organizationId, serviceId));
  });
}

/**
 * Creates a Preview and starts its first Deployment, so the route only parses
 * the request and the module owns the rollback and the AuditEvent.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/previews">,
) {
  const input = await readJson<{ branch?: unknown; ttlHours?: unknown }>(request);

  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;
    const launched = await launchPreview({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
      branch: input.branch,
      ttlHours: input.ttlHours,
    });

    return apiData(launched, 201);
  });
}
