import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import { createServiceVolume, deleteServiceVolume, getServiceVolume } from "@/lib/platform/volumes";

/**
 * Reads a Service's Volume and its usage. Every role may see it: members need to
 * know how much space the Service is using.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/volume">,
) {
  return withOrg(request, "use", async (actor) => {
    const { serviceId } = await context.params;
    return apiData(await getServiceVolume(actor.organizationId, serviceId));
  });
}

/**
 * Adds the Service's one Volume. Owners and admins manage configuration; the
 * Docker Volume is created by the Node Agent on the next Deployment.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/volume">,
) {
  let input: { mountPath?: unknown; sizeMb?: unknown };
  try {
    input = (await request.json()) as { mountPath?: unknown; sizeMb?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;
    const created = await createServiceVolume({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
      mountPath: input.mountPath,
      sizeMb: input.sizeMb,
    });

    return apiData(created, 201);
  });
}

/**
 * Deletes the Volume and its data. The agent removes the Docker Volume, then the
 * row disappears and the Service is marked as needing a redeploy so the mount is
 * dropped from the next container.
 */
export async function DELETE(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/volume">,
) {
  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;
    const deleted = await deleteServiceVolume({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
    });

    return apiData({ id: deleted.id });
  });
}
