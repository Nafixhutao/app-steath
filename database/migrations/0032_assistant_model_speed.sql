-- Real decode speed per model, accumulated from finished runs. The gateway
-- advertises context and capabilities but no throughput, so the picker's Speed
-- column is measured here instead of invented: tokens the provider billed over
-- the milliseconds its stream actually spent emitting them.
CREATE TABLE "admin_assistant_model_speed" (
  "model" text PRIMARY KEY,
  "tokens" bigint NOT NULL DEFAULT 0,
  "decodeMs" bigint NOT NULL DEFAULT 0,
  "samples" integer NOT NULL DEFAULT 0,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
