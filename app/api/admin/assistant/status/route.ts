import { apiData, withAdmin } from "@/lib/platform/api";
import { assistantConfig } from "@/lib/platform/assistant/config";
import { priceOf } from "@/lib/platform/assistant/pricing";
import { listModels } from "@/lib/platform/assistant/provider";
import { activeAssistantProvider } from "@/lib/platform/assistant/providers";
import { getUsage, modelSpeeds } from "@/lib/platform/assistant/store";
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

    const [models, usage, speeds, provider] = await Promise.all([
      // A cold or restarted agent must not blank the page: the budget and the
      // tool list are still useful, and the composer explains the retry.
      listModels(config).catch(() => []),
      getUsage(actor.userId),
      // Measurement is best-effort: a missing table must not hide the models.
      modelSpeeds().catch((): Record<string, number> => ({})),
      activeAssistantProvider().catch(() => null),
    ]);

    const priced = models.map((model) => {
      const price = priceOf(model.id);
      const outputSpeed = speeds[model.id];
      return {
        ...model,
        ...(outputSpeed ? { outputSpeed } : {}),
        ...(price ? { price } : {}),
      };
    });

    // The admin-selected default wins, but only while that model is actually
    // offered; a provider swap must not leave a stale id as the default.
    const preferred = provider?.defaultModel || config.model;
    const defaultModel =
      preferred && priced.some((model) => model.id === preferred)
        ? preferred
        : (priced[0]?.id ?? null);

    return apiData({
      enabled: true,
      models: priced,
      defaultModel,
      usage,
      tools: toolNames(),
    });
  });
}
