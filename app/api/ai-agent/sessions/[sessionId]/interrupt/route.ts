import { apiData, withOrg } from "@/lib/platform/api";
import { recordAudit } from "@/lib/platform/audit";
import { interruptAgentSession } from "@/lib/ai-agent/runtime";

export async function POST(
  request: Request,
  context: RouteContext<"/api/ai-agent/sessions/[sessionId]/interrupt">,
) {
  return withOrg(request, "use", async (actor) => {
    const { sessionId } = await context.params;
    await interruptAgentSession(actor.organizationId, sessionId);
    await recordAudit("agent.turn.interrupted", actor.organizationId, actor.userId, undefined, {
      sessionId,
    });
    return apiData({ interrupted: true });
  });
}
