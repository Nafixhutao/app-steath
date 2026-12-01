import { ApiError } from "@/lib/platform/api-error";
import { assistantConfig } from "./config";
import { assistantInternal } from "./bridge";
import type {
  AssistantConversation,
  AssistantConversationDetail,
  AssistantUsage,
  AssistantUIMessage,
} from "./types";

/**
 * Conversation, message, and usage persistence live in the Rust agent
 * (`assistant-agent/src/storage.rs`). This module keeps the Control Plane's
 * signatures and the budget rule; every row is read and written on the other
 * side of the signed `/internal` boundary.
 */

export async function listConversations(adminUserId: string): Promise<AssistantConversation[]> {
  const data = await assistantInternal<{ conversations: AssistantConversation[] }>(
    "list_conversations",
    { adminUserId },
  );
  return data.conversations;
}

export async function createConversation(
  adminUserId: string,
  model: string | null,
): Promise<AssistantConversation> {
  return assistantInternal<AssistantConversation>("create_conversation", { adminUserId, model });
}

export async function getConversation(
  adminUserId: string,
  conversationId: string,
): Promise<AssistantConversationDetail> {
  return assistantInternal<AssistantConversationDetail>("get_conversation", {
    adminUserId,
    conversationId,
  });
}

export async function requireConversation(
  adminUserId: string,
  conversationId: string,
): Promise<AssistantConversation> {
  return assistantInternal<AssistantConversation>("require_conversation", {
    adminUserId,
    conversationId,
  });
}

export async function archiveConversation(
  adminUserId: string,
  conversationId: string,
): Promise<void> {
  await assistantInternal<{ id: string; archived: boolean }>("archive_conversation", {
    adminUserId,
    conversationId,
  });
}

/**
 * Writes the messages the stream produced. Ids come from the AI SDK message, so
 * re-sending the same turn is idempotent instead of duplicating history.
 */
export async function saveMessages(input: {
  adminUserId: string;
  conversationId: string;
  model: string;
  messages: AssistantUIMessage[];
}): Promise<void> {
  await assistantInternal<{ saved: number }>("save_messages", {
    adminUserId: input.adminUserId,
    conversationId: input.conversationId,
    model: input.model,
    messages: input.messages,
  });
}

export async function getUsage(adminUserId: string): Promise<AssistantUsage> {
  const config = assistantConfig();
  const usage = await assistantInternal<{
    day: string;
    requests: number;
    promptTokens: number;
    completionTokens: number;
  }>("usage", { adminUserId });

  return {
    ...usage,
    budgetTokens: config.dailyTokenBudget,
  };
}

export async function assertWithinBudget(adminUserId: string): Promise<void> {
  const usage = await getUsage(adminUserId);
  if (usage.promptTokens + usage.completionTokens >= usage.budgetTokens) {
    throw new ApiError(
      429,
      "assistant_budget_exhausted",
      `The daily assistant budget of ${usage.budgetTokens.toLocaleString("en-US")} tokens is spent. It resets at 00:00 UTC.`,
    );
  }
}

export async function recordUsage(
  adminUserId: string,
  promptTokens: number,
  completionTokens: number,
): Promise<void> {
  await assistantInternal<{ recorded: boolean }>("record_usage", {
    adminUserId,
    promptTokens,
    completionTokens,
  });
}

/**
 * Adds one finished run to the per-model speed average. Only tokens the provider
 * actually billed count, and the window is the time it spent streaming them, so
 * a slow tool call or a cold queue does not make the model look slow.
 */
export async function recordModelSpeed(
  model: string,
  tokens: number,
  decodeMs: number,
): Promise<void> {
  if (tokens <= 0 || decodeMs <= 0) return;
  await assistantInternal<{ recorded: boolean }>("record_model_speed", {
    model,
    tokens,
    decodeMs,
  });
}

/** Measured tokens per second, keyed by the model id the picker uses. */
export async function modelSpeeds(): Promise<Record<string, number>> {
  return assistantInternal<Record<string, number>>("model_speeds");
}
