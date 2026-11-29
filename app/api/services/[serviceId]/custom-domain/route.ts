import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import {
  addServiceCustomDomain,
  deleteServiceCustomDomain,
  getServiceCustomDomain,
} from "@/lib/platform/custom-domains";

/**
 * Reads the Service's Custom Domain. Every role may see the hostname and the DNS
 * instructions; only owners and admins may change them.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/custom-domain">,
) {
  return withOrg(request, "use", async (actor) => {
    const { serviceId } = await context.params;
    return apiData(await getServiceCustomDomain(actor.organizationId, serviceId));
  });
}

/**
 * Adds the one Custom Domain a Service may have. It starts `pending`: the owner
 * must publish the TXT record and point DNS at the platform before verification.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/custom-domain">,
) {
  let input: { hostname?: unknown };
  try {
    input = (await request.json()) as { hostname?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;
    const domain = await addServiceCustomDomain({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
      hostname: input.hostname,
    });

    return apiData(domain);
  });
}

/**
 * Removes the Custom Domain, its route and its certificate status. The route is
 * removed first: a node that cannot be reached fails the delete so an orphan
 * route can never keep serving a domain the user deleted.
 */
export async function DELETE(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/custom-domain">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;
    const removed = await deleteServiceCustomDomain({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
    });

    return apiData(removed);
  });
}
