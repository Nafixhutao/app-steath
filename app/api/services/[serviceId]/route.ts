import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import { deleteService, getService, setServiceAutoDeploy } from "@/lib/platform/services";

export async function GET(request: Request, context: RouteContext<"/api/services/[serviceId]">) {
  return withOrg(request, "use", async (actor) => {
    const { serviceId } = await context.params;
    return apiData(await getService(actor.organizationId, serviceId));
  });
}

/**
 * Updates the one Service setting the dashboard can change after creation:
 * whether a moved branch starts a Deployment by itself.
 */
export async function PATCH(request: Request, context: RouteContext<"/api/services/[serviceId]">) {
  let input: { autoDeploy?: unknown };
  try {
    input = (await request.json()) as typeof input;
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    if (typeof input.autoDeploy !== "boolean") {
      throw new ApiError(400, "invalid_auto_deploy", "autoDeploy must be true or false.");
    }

    const { serviceId } = await context.params;
    const service = await setServiceAutoDeploy({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
      autoDeploy: input.autoDeploy,
    });

    return apiData(service);
  });
}

export async function DELETE(request: Request, context: RouteContext<"/api/services/[serviceId]">) {
  let input: { confirmation?: unknown };
  try {
    input = (await request.json()) as { confirmation?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;
    const deleted = await deleteService({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
      confirmation: input.confirmation,
    });

    return apiData({ id: deleted.id });
  });
}
