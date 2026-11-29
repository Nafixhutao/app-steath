import { pool } from "@/lib/platform/db";
import { apiData, readJson, withOrg } from "@/lib/platform/api";
import { recordAudit } from "@/lib/platform/audit";
import { triggerDeployment } from "@/lib/platform/deployments";
import { createPreview, listPreviews } from "@/lib/platform/previews";

/**
 * Preview environments of one Service. A Preview is a Service row with its own
 * Platform Subdomain, so the dashboard can open it like any other Service; this
 * route is only the create/list pair the parent page needs.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/previews">,
) {
  return withOrg(request, ["owner", "admin", "member"], async (actor) => {
    const { serviceId } = await context.params;
    return apiData(await listPreviews(actor.organizationId, serviceId));
  });
}

/**
 * Creates a Preview and starts its first Deployment. If the Deployment cannot
 * be queued (no healthy Node Agent) the Preview row is removed again, so a
 * failed create never leaves a hostname pointing at nothing.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/api/services/[serviceId]/previews">,
) {
  const input = await readJson<{ branch?: unknown; ttlHours?: unknown }>(request);

  return withOrg(request, ["owner", "admin"], async (actor) => {
    const { serviceId } = await context.params;
    const preview = await createPreview({
      organizationId: actor.organizationId,
      serviceId,
      branch: input.branch,
      ttlHours: input.ttlHours,
    });

    let deployment;
    try {
      const triggered = await triggerDeployment({
        organizationId: actor.organizationId,
        serviceId: preview.id,
        userId: actor.userId,
      });
      deployment = triggered.deployment;
    } catch (error) {
      await pool.query('DELETE FROM "service" WHERE "id" = $1', [preview.id]);
      throw error;
    }

    await recordAudit("preview.created", actor.organizationId, actor.userId, undefined, {
      projectId: preview.projectId,
      serviceId,
      previewId: preview.id,
      branch: preview.branch,
      deploymentId: deployment.id,
    });

    return apiData({ preview, deployment }, 201);
  });
}
