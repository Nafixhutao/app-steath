import { apiData, readJson, withOrg } from "@/lib/platform/api";
import { recordAudit } from "@/lib/platform/audit";
import { ApiError } from "@/lib/platform/api-error";
import { promptAgentSession } from "@/lib/ai-agent/runtime";

const MAX_PROMPT = 32_000;

export async function POST(
  request: Request,
  context: RouteContext<"/api/ai-agent/sessions/[sessionId]/prompt">,
) {
  return withOrg(request, "use", async (actor) => {
    const { sessionId } = await context.params;
    const body = await readJson<{ prompt?: unknown }>(request);
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
      throw new ApiError(400, "prompt_required", "A prompt is required.");
    }
    if (prompt.length > MAX_PROMPT) {
      throw new ApiError(400, "prompt_too_long", "The prompt is too long.");
    }

    await promptAgentSession(actor.organizationId, sessionId, prompt);
    await recordAudit("agent.prompt.sent", actor.organizationId, actor.userId, undefined, {
      sessionId,
      characters: prompt.length,
    });
    return apiData({ accepted: true }, 202);
  });
}
