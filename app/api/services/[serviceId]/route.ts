import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import { recordAudit } from "@/lib/platform/audit";
import { requireOrganizationRole } from "@/lib/platform/organization-management";
import { deleteService, getService, setServiceAutoDeploy } from "@/lib/platform/services";

export async function GET(request: Request, context: RouteContext<"/api/services/[serviceId]">) {
  return withOrg(request, ["owner", "admin", "member"], async (actor) => {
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

  try {
    if (typeof input.autoDeploy !== "boolean") {
      throw new ApiError(400, "invalid_auto_deploy", "autoDeploy must be true or false.");
    }

    const actor = await requireOrganizationRole(request.headers, ["owner", "admin"]);
    const { serviceId } = await context.params;
    const service = await setServiceAutoDeploy({
      organizationId: actor.organizationId,
      serviceId,
      autoDeploy: input.autoDeploy,
    });

    await recordAudit("service.updated", actor.organizationId, actor.userId, undefined, {
      serviceId: service.id,
      autoDeploy: service.autoDeploy,
    });

    return apiData(service);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, context: RouteContext<"/api/services/[serviceId]">) {
  let input: { confirmation?: unknown };
  try {
    input = (await request.json()) as { confirmation?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  try {
    const actor = await requireOrganizationRole(request.headers, ["owner", "admin"]);
    const { serviceId } = await context.params;
    const deleted = await deleteService({
      organizationId: actor.organizationId,
      serviceId,
      confirmation: input.confirmation,
    });

    await recordAudit("service.deleted", actor.organizationId, actor.userId, undefined, {
      projectId: deleted.projectId,
      serviceId: deleted.id,
      name: deleted.name,
      slug: deleted.slug,
    });

    return apiData({ id: deleted.id });
  } catch (error) {
    return apiError(error);
  }
}
