import { apiData, withOrg } from "@/lib/platform/api";
import { recordAudit } from "@/lib/platform/audit";
import { deleteAgentSession, getAgentSession } from "@/lib/ai-agent/runtime";

export async function GET(
  request: Request,
  context: RouteContext<"/api/ai-agent/sessions/[sessionId]">,
) {
  return withOrg(request, "use", async (actor) => {
    const { sessionId } = await context.params;
    return apiData(await getAgentSession(actor.organizationId, sessionId));
  });
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/ai-agent/sessions/[sessionId]">,
) {
  return withOrg(request, "use", async (actor) => {
    const { sessionId } = await context.params;
    await deleteAgentSession(actor.organizationId, sessionId);
    await recordAudit("agent.session.deleted", actor.organizationId, actor.userId, undefined, {
      sessionId,
    });
    return apiData({ deleted: true });
  });
}
