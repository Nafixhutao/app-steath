import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import { capabilities } from "@/lib/capabilities";
import {
  disableProjectDatabaseProxy,
  enableProjectDatabaseProxy,
  getProjectDatabase,
} from "@/lib/platform/databases";

/**
 * Reads the public proxy state. Every role may see whether it is enabled and
 * which CIDRs are allowed; only owners and admins receive the public connection
 * string, because it carries the password.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/database/proxy">,
) {
  return withOrg(request, "use", async (actor) => {
    const { projectId } = await context.params;
    const state = await getProjectDatabase({
      organizationId: actor.organizationId,
      projectId,
      includeConnectionString: capabilities(actor.role).canManage,
    });

    if (!state.database) {
      throw new ApiError(404, "database_not_found", "This Project has no Database.");
    }

    return apiData(state.database.proxy);
  });
}

/**
 * Enables the public proxy or replaces its allowlist. The body must carry at
 * least one CIDR: a public Database is never open to every address by accident.
 */
export async function PUT(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/database/proxy">,
) {
  let input: { allowlist?: unknown };
  try {
    input = (await request.json()) as { allowlist?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { projectId } = await context.params;
    const { proxy } = await enableProjectDatabaseProxy({
      organizationId: actor.organizationId,
      projectId,
      allowlist: input.allowlist,
    });

    return apiData(proxy);
  });
}

/**
 * Disables the public proxy. The agent stops the listener and revokes the port
 * before the Control Plane forgets the endpoint.
 */
export async function DELETE(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/database/proxy">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { projectId } = await context.params;
    const { proxy } = await disableProjectDatabaseProxy({
      organizationId: actor.organizationId,
      projectId,
      actorUserId: actor.userId,
    });

    return apiData(proxy);
  });
}
