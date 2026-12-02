import { redirect } from "next/navigation";

/**
 * The Console Assistant used to live here. `/admin/ai-chat` is now the only
 * chat screen, so old links keep working without a second implementation.
 */
export default function AdminAssistantPage() {
  redirect("/admin/ai-chat");
}
