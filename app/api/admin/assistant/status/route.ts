import { apiData, withAdmin } from "@/lib/platform/api";
import { assistantConfig } from "@/lib/platform/assistant/config";
import { listModels } from "@/lib/platform/assistant/provider";
import { getUsage } from "@/lib/platform/assistant/store";
import { toolNames } from "@/lib/platform/assistant/tools";

/**
 * Everything the assistant page needs before the first keystroke: whether the
 * feature is on, which models exist and how much context each one has, the
 * admin's daily budget, and the tool names for the empty state.
 *
 * This endpoint answers 200 even when the feature is off. A disabled feature is
 * a normal state the page renders, not an error the admin has to decode.
 */
export async function GET(request: Request) {
  return withAdmin(request, async (actor) => {
    const config = assistantConfig();

    if (!config.enabled || !config.agentSecret) {
      return apiData({
        enabled: false,
        models: [],
        defaultModel: null,
        usage: null,
        tools: [],
      });
    }

    const [models, usage] = await Promise.all([
      // A cold or restarted agent must not blank the page: the budget and the
      // tool list are still useful, and the composer explains the retry.
      listModels(config).catch(() => []),
      getUsage(actor.userId),
    ]);

    return apiData({
      enabled: true,
      models,
      defaultModel: config.model || models[0]?.id || null,
      usage,
      tools: toolNames(),
    });
  });
}
