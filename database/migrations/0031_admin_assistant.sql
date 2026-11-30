-- The Console Assistant keeps its own transcript. It deliberately does not reuse
-- "job": that table is the worker's queue, and every row in it is a unit of work
-- the worker will claim. An assistant turn is not work and must never surface on
-- Admin → Runs or starve a real Build Job.
--
-- Ownership is per Platform Admin, not per Organization: the assistant reads
-- cross-Organization data, so the only meaningful boundary is the admin account
-- that started the conversation.
CREATE TABLE "admin_assistant_conversation" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "adminUserId" text NOT NULL,
  "title" text NOT NULL DEFAULT 'New conversation',
  -- The model used for the latest turn, so reopening a conversation restores
  -- the same context window in the meter.
  "model" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "archivedAt" timestamptz
);

-- The only list query: this admin's conversations, newest first.
CREATE INDEX "idx_admin_assistant_conversation_owner"
ON "admin_assistant_conversation" ("adminUserId", "updatedAt" DESC)
WHERE "archivedAt" IS NULL;

-- One row per rendered message. `parts` is the AI SDK UIMessage part array, so a
-- reopened conversation renders exactly what the stream produced, including tool
-- calls and their output.
CREATE TABLE "admin_assistant_message" (
  "id" text PRIMARY KEY,
  "conversationId" text NOT NULL
    REFERENCES "admin_assistant_conversation" ("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "parts" jsonb NOT NULL,
  "metadata" jsonb,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX "idx_admin_assistant_message_conversation"
ON "admin_assistant_message" ("conversationId", "createdAt");

-- The daily token budget is enforced here rather than in memory, because the
-- Control Plane runs more than one process (web + worker) and a restart must not
-- reset spending. `day` is the server's UTC date.
CREATE TABLE "admin_assistant_usage" (
  "adminUserId" text NOT NULL,
  "day" date NOT NULL,
  "requests" integer NOT NULL DEFAULT 0,
  "promptTokens" bigint NOT NULL DEFAULT 0,
  "completionTokens" bigint NOT NULL DEFAULT 0,
  PRIMARY KEY ("adminUserId", "day")
);
