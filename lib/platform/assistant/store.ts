import { ApiError } from "@/lib/platform/api-error";
import { pool } from "@/lib/platform/db";
import { assistantConfig } from "./config";
import type {
  AssistantConversation,
  AssistantConversationDetail,
  AssistantMessageMetadata,
  AssistantUsage,
  AssistantUIMessage,
} from "./types";

/** How many messages a reopened conversation restores. */
const RESTORE_LIMIT = 60;
const MAX_CONVERSATIONS = 50;

type ConversationRow = {
  id: string;
  title: string;
  model: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type MessageRow = {
  id: string;
  role: string;
  parts: unknown;
  metadata: unknown;
  createdAt: Date;
};

function toConversation(row: ConversationRow): AssistantConversation {
  return {
    id: row.id,
    title: row.title,
    model: row.model,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listConversations(adminUserId: string): Promise<AssistantConversation[]> {
  const result = await pool.query<ConversationRow>(
    `SELECT "id", "title", "model", "createdAt", "updatedAt"
     FROM "admin_assistant_conversation"
     WHERE "adminUserId" = $1 AND "archivedAt" IS NULL
     ORDER BY "updatedAt" DESC
     LIMIT ${MAX_CONVERSATIONS}`,
    [adminUserId],
  );

  return result.rows.map(toConversation);
}

export async function createConversation(
  adminUserId: string,
  model: string | null,
): Promise<AssistantConversation> {
  const result = await pool.query<ConversationRow>(
    `INSERT INTO "admin_assistant_conversation" ("adminUserId", "model")
     VALUES ($1, $2)
     RETURNING "id", "title", "model", "createdAt", "updatedAt"`,
    [adminUserId, model],
  );

  return toConversation(result.rows[0]);
}

export async function getConversation(
  adminUserId: string,
  conversationId: string,
): Promise<AssistantConversationDetail> {
  const conversation = await requireConversation(adminUserId, conversationId);

  const result = await pool.query<MessageRow>(
    `SELECT "id", "role", "parts", "metadata", "createdAt" FROM (
       SELECT "id", "role", "parts", "metadata", "createdAt"
       FROM "admin_assistant_message"
       WHERE "conversationId" = $1
       ORDER BY "createdAt" DESC
       LIMIT ${RESTORE_LIMIT}
     ) recent
     ORDER BY "createdAt" ASC`,
    [conversationId],
  );

  return {
    ...conversation,
    messages: result.rows.map((row) => {
      const metadata = (row.metadata ?? {}) as AssistantMessageMetadata;
      return {
        id: row.id,
        role: row.role as AssistantUIMessage["role"],
        parts: row.parts as AssistantUIMessage["parts"],
        metadata: { ...metadata, createdAt: row.createdAt.toISOString() },
      };
    }),
  };
}

export async function requireConversation(
  adminUserId: string,
  conversationId: string,
): Promise<AssistantConversation> {
  const result = await pool.query<ConversationRow>(
    `SELECT "id", "title", "model", "createdAt", "updatedAt"
     FROM "admin_assistant_conversation"
     WHERE "id" = $1 AND "adminUserId" = $2 AND "archivedAt" IS NULL`,
    [conversationId, adminUserId],
  );

  const row = result.rows[0];
  if (!row) {
    // 404 rather than 403: another admin must not learn that this id exists.
    throw new ApiError(404, "conversation_not_found", "Conversation not found.");
  }

  return toConversation(row);
}

export async function archiveConversation(
  adminUserId: string,
  conversationId: string,
): Promise<void> {
  await requireConversation(adminUserId, conversationId);
  await pool.query(
    `UPDATE "admin_assistant_conversation"
     SET "archivedAt" = now(), "updatedAt" = now()
     WHERE "id" = $1 AND "adminUserId" = $2`,
    [conversationId, adminUserId],
  );
}

function titleFrom(messages: AssistantUIMessage[]): string | null {
  for (const message of messages) {
    if (message.role !== "user") continue;
    const text = message.parts
      .filter((part): part is { type: "text"; text: string } => part.type === "text")
      .map((part) => part.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) return text.length > 70 ? `${text.slice(0, 70)}…` : text;
  }
  return null;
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
  await requireConversation(input.adminUserId, input.conversationId);

  for (const message of input.messages) {
    await pool.query(
      `INSERT INTO "admin_assistant_message" ("id", "conversationId", "role", "parts", "metadata")
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
       ON CONFLICT ("id") DO UPDATE
       SET "parts" = EXCLUDED."parts", "metadata" = EXCLUDED."metadata"`,
      [
        message.id,
        input.conversationId,
        message.role,
        JSON.stringify(message.parts ?? []),
        message.metadata ? JSON.stringify(message.metadata) : null,
      ],
    );
  }

  const title = titleFrom(input.messages);
  await pool.query(
    `UPDATE "admin_assistant_conversation"
     SET "updatedAt" = now(),
         "model" = $2,
         "title" = CASE WHEN "title" = 'New conversation' AND $3::text IS NOT NULL THEN $3 ELSE "title" END
     WHERE "id" = $1`,
    [input.conversationId, input.model, title],
  );
}

export async function getUsage(adminUserId: string): Promise<AssistantUsage> {
  const config = assistantConfig();
  const result = await pool.query<{
    day: string;
    requests: number;
    prompt_tokens: string;
    completion_tokens: string;
  }>(
    `SELECT to_char("day", 'YYYY-MM-DD') AS "day",
            "requests",
            "promptTokens"::text AS "prompt_tokens",
            "completionTokens"::text AS "completion_tokens"
     FROM "admin_assistant_usage"
     WHERE "adminUserId" = $1 AND "day" = (now() AT TIME ZONE 'utc')::date`,
    [adminUserId],
  );

  const row = result.rows[0];
  return {
    day: row?.day ?? new Date().toISOString().slice(0, 10),
    requests: row?.requests ?? 0,
    promptTokens: Number(row?.prompt_tokens ?? 0),
    completionTokens: Number(row?.completion_tokens ?? 0),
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
  await pool.query(
    `INSERT INTO "admin_assistant_usage" ("adminUserId", "day", "requests", "promptTokens", "completionTokens")
     VALUES ($1, (now() AT TIME ZONE 'utc')::date, 1, $2, $3)
     ON CONFLICT ("adminUserId", "day") DO UPDATE
     SET "requests" = "admin_assistant_usage"."requests" + 1,
         "promptTokens" = "admin_assistant_usage"."promptTokens" + EXCLUDED."promptTokens",
         "completionTokens" = "admin_assistant_usage"."completionTokens" + EXCLUDED."completionTokens"`,
    [adminUserId, Math.max(promptTokens, 0), Math.max(completionTokens, 0)],
  );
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
  await pool.query(
    `INSERT INTO "admin_assistant_model_speed" ("model", "tokens", "decodeMs", "samples")
     VALUES ($1, $2, $3, 1)
     ON CONFLICT ("model") DO UPDATE
     SET "tokens" = "admin_assistant_model_speed"."tokens" + EXCLUDED."tokens",
         "decodeMs" = "admin_assistant_model_speed"."decodeMs" + EXCLUDED."decodeMs",
         "samples" = "admin_assistant_model_speed"."samples" + 1,
         "updatedAt" = now()`,
    [model, Math.max(tokens, 0), Math.max(decodeMs, 0)],
  );
}

/** Measured tokens per second, keyed by the model id the picker uses. */
export async function modelSpeeds(): Promise<Record<string, number>> {
  const result = await pool.query<{ model: string; tokens: string; decode_ms: string }>(
    `SELECT "model", "tokens"::text AS "tokens", "decodeMs"::text AS "decode_ms"
     FROM "admin_assistant_model_speed"
     WHERE "decodeMs" > 0`,
  );
  const speeds: Record<string, number> = {};
  for (const row of result.rows) {
    const ms = Number(row.decode_ms);
    if (ms > 0) speeds[row.model] = Math.round((Number(row.tokens) / ms) * 1000);
  }
  return speeds;
}
