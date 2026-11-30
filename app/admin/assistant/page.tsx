import { AssistantChat } from "./assistant-chat";

/**
 * The Console Assistant. The gate is the `/admin` layout's; this page only
 * composes. It is deliberately not a ported Forge screen: there is no Forge
 * equivalent, and everything here is local.
 */
export default function AdminAssistantPage() {
  return <AssistantChat />;
}
