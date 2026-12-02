import { apiData, withOrg } from "@/lib/platform/api";
import { agentRuntimeConfig, agentRuntimeInfo } from "@/lib/ai-agent/runtime";

/**
 * Reports whether this deployment has an AI Agent runtime and, when it does,
 * the Codex version and node capacity. The dashboard renders a setup notice
 * instead of a broken chat when the runtime is absent.
 */
export async function GET(request: Request) {
  return withOrg(request, "use", async () => {
    if (!agentRuntimeConfig()) {
      return apiData({ enabled: false, info: null });
    }
    const info = await agentRuntimeInfo().catch(() => null);
    return apiData({ enabled: info !== null, info });
  });
}
