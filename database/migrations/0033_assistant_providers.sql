-- The Console Assistant used to take its provider from the ai-chat process
-- environment. That made adding or rotating a provider a redeploy. The Control
-- Plane now owns the configuration and stores the key sealed with the platform
-- key; the Rust agent receives the credential per request over the internal
-- network and never gains a database connection.
--
-- At most one row may be active: the model list must come from exactly one
-- provider, otherwise two catalogs with the same model id would be mixed.
CREATE TABLE "assistant_provider" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "label" text NOT NULL,
  "baseUrl" text NOT NULL,
  "apiKeyEncrypted" text,
  "defaultModel" text,
  "active" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

-- A partial unique index enforces "one active provider" in the database instead
-- of relying on every write path to remember it.
CREATE UNIQUE INDEX "idx_assistant_provider_active"
ON "assistant_provider" ("active")
WHERE "active";
