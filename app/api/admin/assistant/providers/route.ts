import { apiData, readJson, withAdmin } from "@/lib/platform/api";
import { recordPlatformAudit } from "@/lib/platform/audit";
import {
  deploymentProviderSummary,
  importDeploymentProvider,
  listAssistantProviders,
  saveAssistantProvider,
} from "@/lib/platform/assistant/providers";

/**
 * AI provider configuration for the Console Assistant. Keys are write-only:
 * reads return a fixed mask, and every change is audited without the secret.
 */
export async function GET(request: Request) {
  return withAdmin(request, async () => {
    const providers = await listAssistantProviders();
    return apiData({
      providers,
      // Only meaningful before the first row exists; it lets the panel offer a
      // one-click import of the deployment configuration.
      deployment: providers.length === 0 ? deploymentProviderSummary() : null,
    });
  });
}

export async function POST(request: Request) {
  return withAdmin(request, async (actor) => {
    const body = await readJson<{
      source?: unknown;
      label?: unknown;
      baseUrl?: unknown;
      apiKey?: unknown;
      defaultModel?: unknown;
      active?: unknown;
    }>(request);

    if (body.source === "environment") {
      const provider = await importDeploymentProvider();
      await recordPlatformAudit("platform.assistant_provider_imported", actor.userId, {
        id: provider.id,
        label: provider.label,
        active: provider.active,
        hasKey: provider.hasKey,
      });
      return apiData(provider, 201);
    }

    const provider = await saveAssistantProvider(body);
    await recordPlatformAudit("platform.assistant_provider_created", actor.userId, {
      id: provider.id,
      label: provider.label,
      baseUrl: provider.baseUrl,
      active: provider.active,
      hasKey: provider.hasKey,
    });
    return apiData(provider, 201);
  });
}
