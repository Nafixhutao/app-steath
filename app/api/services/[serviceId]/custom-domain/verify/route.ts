import { apiData, withOrg } from "@/lib/platform/api";
import { verifyServiceCustomDomain } from "@/lib/platform/custom-domains";

/**
 * Checks the TXT record and DNS resolution, then routes the hostname when they
 * match. A failed check is recorded on the domain and returned with 200, so the
 * dashboard can show the reason without treating it as a server error.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/custom-domain/verify">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;

    return apiData(
      await verifyServiceCustomDomain({
        organizationId: actor.organizationId,
        serviceId,
        actorUserId: actor.userId,
      }),
    );
  });
}
