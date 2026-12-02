import { apiData, withAdmin } from "@/lib/platform/api";
import { archiveConversation, getConversation } from "@/lib/platform/assistant/store";

/** One conversation with the last 60 messages, ready for the chat hook. */
export async function GET(
  request: Request,
  context: RouteContext<"/api/admin/assistant/conversations/[conversationId]">,
) {
  return withAdmin(request, async (actor) => {
    const { conversationId } = await context.params;
    const conversation = await getConversation(actor.userId, conversationId);
    return apiData(conversation);
  });
}

/**
 * Archiving hides a conversation without deleting its transcript, so an admin
 * who archived by mistake can still be helped from the database. Ownership is
 * checked in the store, which answers 404 for another admin's id.
 */
export async function DELETE(
  request: Request,
  context: RouteContext<"/api/admin/assistant/conversations/[conversationId]">,
) {
  return withAdmin(request, async (actor) => {
    const { conversationId } = await context.params;
    await archiveConversation(actor.userId, conversationId);
    return apiData({ id: conversationId, archived: true });
  });
}
