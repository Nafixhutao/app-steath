import { AdminAiChat } from "./admin-ai-chat";

/**
 * TuffUI AI Chat screen for the Platform Admin console.
 *
 * Access is enforced by `app/admin/layout.tsx`: a tenant is redirected to the
 * dashboard and an anonymous visitor to the landing page before this renders.
 * This page only composes; it does not add a second auth path.
 */
export default function AdminAiChatPage() {
  return <AdminAiChat />;
}
