import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import {
  createEnvironmentVariable,
  listEnvironmentVariables,
} from "@/lib/platform/environment-variables";

/**
 * Lists a Service's Environment Variables. Every role may see the keys, but the
 * values are always masked here: only an explicit reveal returns a value, and
 * that is limited to owners and admins.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/environment-variables">,
) {
  return withOrg(request, "use", async (actor) => {
    const { serviceId } = await context.params;
    return apiData(await listEnvironmentVariables(actor.organizationId, serviceId));
  });
}

/**
 * Adds an Environment Variable. Only owners and admins manage configuration.
 * The AuditEvent records the key, never the value, so the secret stays out of
 * the audit trail.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/environment-variables">,
) {
  let input: { key?: unknown; value?: unknown };
  try {
    input = (await request.json()) as { key?: unknown; value?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { serviceId } = await context.params;
    const created = await createEnvironmentVariable({
      organizationId: actor.organizationId,
      serviceId,
      actorUserId: actor.userId,
      key: input.key,
      value: input.value,
    });

    return apiData(created, 201);
  });
}
