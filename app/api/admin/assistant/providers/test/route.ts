import { apiData, readJson, withAdmin } from "@/lib/platform/api";
import { ApiError } from "@/lib/platform/api-error";
import { assistantConfig } from "@/lib/platform/assistant/config";
import { priceOf } from "@/lib/platform/assistant/pricing";
import { normalizeProviderBaseUrl } from "@/lib/platform/assistant/provider-config";
import { listProviderModels } from "@/lib/platform/assistant/provider";
import { storedAssistantProvider } from "@/lib/platform/assistant/providers";

/**
 * Probes a provider with the Rust agent's own catalog parser, so the Admin
 * Console sees exactly the context window and capabilities a run would use.
 * The key is accepted from the form for an unsaved provider and is never echoed.
 */
export async function POST(request: Request) {
  return withAdmin(request, async () => {
    const config = assistantConfig();
    if (!config.agentSecret) {
      throw new ApiError(
        503,
        "assistant_not_configured",
        "The Console Assistant has no internal secret configured.",
      );
    }

    const body = await readJson<{ id?: unknown; baseUrl?: unknown; apiKey?: unknown }>(request);
    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : null;
    const stored = id ? await storedAssistantProvider(id) : null;
    if (id && !stored) {
      throw new ApiError(404, "assistant_provider_not_found", "Unknown AI provider.");
    }

    const baseUrl = normalizeProviderBaseUrl(body.baseUrl ?? stored?.baseUrl);
    const typedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    const apiKey = typedKey || stored?.apiKey || "";

    const models = await listProviderModels(config, { baseUrl, apiKey });
    return apiData({
      baseUrl,
      models: models.map((model) => {
        const price = priceOf(model.id);
        return price ? { ...model, price } : model;
      }),
    });
  });
}
