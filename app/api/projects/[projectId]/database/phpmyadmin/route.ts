import { apiData, withOrg } from "@/lib/platform/api";
import { beginPhpMyAdminSession } from "@/lib/platform/databases";

/**
 * Mints the one-time link the dashboard opens for a logged-in phpMyAdmin.
 *
 * The link points at the phpMyAdmin hostname's sign-in bridge, not at this API,
 * because phpMyAdmin's session cookie is same-origin and `__Secure-`: a session
 * started anywhere else would never be sent back to phpMyAdmin. The token
 * expires in 60 seconds and is spent on first use.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/database/phpmyadmin">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { projectId } = await context.params;

    return apiData(
      await beginPhpMyAdminSession({
        organizationId: actor.organizationId,
        projectId,
        actorUserId: actor.userId,
      }),
    );
  });
}
