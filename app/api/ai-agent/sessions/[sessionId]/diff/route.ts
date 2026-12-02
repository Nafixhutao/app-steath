import { apiData, withOrg } from "@/lib/platform/api";
import { getAgentDiff } from "@/lib/ai-agent/runtime";

export async function GET(
  request: Request,
  context: RouteContext<"/api/ai-agent/sessions/[sessionId]/diff">,
) {
  return withOrg(request, "use", async (actor) => {
    const { sessionId } = await context.params;
    return apiData(await getAgentDiff(actor.organizationId, sessionId));
  });
}
