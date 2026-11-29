import { apiData, withOrg } from "@/lib/platform/api";
import { loadServiceManifest } from "@/lib/platform/manifest";

/**
 * The Service's configuration as a read-only manifest. Owners, admins, and
 * members may read it: it carries Environment Variable names, never values.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/manifest">,
) {
  return withOrg(request, ["owner", "admin", "member"], async (actor) => {
    const { serviceId } = await context.params;

    return apiData(await loadServiceManifest(actor.organizationId, serviceId));
  });
}
