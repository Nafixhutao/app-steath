import { apiData, readJson, withAdmin } from "@/lib/platform/api";
import { requireAssistant } from "@/lib/platform/assistant/config";
import { activeAssistantProvider } from "@/lib/platform/assistant/providers";
import { createConversation, listConversations } from "@/lib/platform/assistant/store";

/** This admin's conversations, newest first. Platform Admins never share them. */
export async function GET(request: Request) {
  return withAdmin(request, async (actor) => {
    const conversations = await listConversations(actor.userId);
    return apiData({ conversations });
  });
}

/**
 * Starts a conversation before the first message, so the chat hook has a stable
 * id from the beginning and a stream can never land in a conversation that does
 * not exist yet.
 */
export async function POST(request: Request) {
  return withAdmin(request, async (actor) => {
    const config = requireAssistant();
    const body = await readJson<{ model?: unknown }>(request).catch(() => ({ model: undefined }));
    const requested = typeof body.model === "string" ? body.model.slice(0, 200) : "";
    const provider = await activeAssistantProvider().catch(() => null);
    const conversation = await createConversation(
      actor.userId,
      requested || provider?.defaultModel || config.model || null,
    );

    return apiData(conversation, 201);
  });
}
