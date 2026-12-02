import { request } from "@/lib/platform/http";
import type {
  AssistantConversation,
  AssistantConversationDetail,
  AssistantModel,
  AssistantUsage,
} from "@/lib/platform/assistant/types";

/** Client bindings for the Console Assistant endpoints. */

export type AssistantStatus = {
  enabled: boolean;
  models: AssistantModel[];
  defaultModel: string | null;
  usage: AssistantUsage | null;
  tools: string[];
};

export function getAssistantStatus(): Promise<AssistantStatus> {
  return request<AssistantStatus>("/api/admin/assistant/status", { cache: "no-store" });
}

export function listAssistantConversations(): Promise<{ conversations: AssistantConversation[] }> {
  return request<{ conversations: AssistantConversation[] }>("/api/admin/assistant/conversations", {
    cache: "no-store",
  });
}

export function createAssistantConversation(model?: string | null): Promise<AssistantConversation> {
  return request<AssistantConversation>("/api/admin/assistant/conversations", {
    method: "POST",
    body: { model: model ?? undefined },
  });
}

export function getAssistantConversation(id: string): Promise<AssistantConversationDetail> {
  return request<AssistantConversationDetail>(
    `/api/admin/assistant/conversations/${encodeURIComponent(id)}`,
    { cache: "no-store" },
  );
}

export function archiveAssistantConversation(id: string): Promise<{ id: string }> {
  return request<{ id: string }>(`/api/admin/assistant/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
