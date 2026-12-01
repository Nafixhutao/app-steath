import { apiData, readJson, withAdmin } from "@/lib/platform/api";
import { recordPlatformAudit } from "@/lib/platform/audit";
import { deleteAssistantProvider, saveAssistantProvider } from "@/lib/platform/assistant/providers";

/** Updates one provider. An empty API key keeps the stored credential. */
export async function PATCH(
  request: Request,
  context: RouteContext<"/api/admin/assistant/providers/[providerId]">,
) {
  return withAdmin(request, async (actor) => {
    const { providerId } = await context.params;
    const body = await readJson<{
      label?: unknown;
      baseUrl?: unknown;
      apiKey?: unknown;
      defaultModel?: unknown;
      active?: unknown;
    }>(request);

    const provider = await saveAssistantProvider({ ...body, id: providerId });
    await recordPlatformAudit("platform.assistant_provider_updated", actor.userId, {
      id: provider.id,
      label: provider.label,
      baseUrl: provider.baseUrl,
      active: provider.active,
      hasKey: provider.hasKey,
    });
    return apiData(provider);
  });
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/admin/assistant/providers/[providerId]">,
) {
  return withAdmin(request, async (actor) => {
    const { providerId } = await context.params;
    await deleteAssistantProvider(providerId);
    await recordPlatformAudit("platform.assistant_provider_deleted", actor.userId, {
      id: providerId,
    });
    return apiData({ id: providerId });
  });
}
