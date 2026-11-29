import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import {
  deleteEnvironmentVariable,
  updateEnvironmentVariable,
} from "@/lib/platform/environment-variables";

/**
 * Updates an Environment Variable's key, value, or both. The AuditEvent records
 * which key changed, never what it changed to.
 */
export async function PATCH(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/environment-variables/[variableId]">,
) {
  let input: { key?: unknown; value?: unknown };
  try {
    input = (await request.json()) as { key?: unknown; value?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { serviceId, variableId } = await context.params;
    const updated = await updateEnvironmentVariable({
      organizationId: actor.organizationId,
      serviceId,
      variableId,
      actorUserId: actor.userId,
      key: input.key,
      value: input.value,
    });

    return apiData(updated);
  });
}

/** Removes one Environment Variable. The values it sealed are gone with it. */
export async function DELETE(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/environment-variables/[variableId]">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { serviceId, variableId } = await context.params;
    const deleted = await deleteEnvironmentVariable({
      organizationId: actor.organizationId,
      serviceId,
      variableId,
      actorUserId: actor.userId,
    });

    return apiData(deleted);
  });
}
