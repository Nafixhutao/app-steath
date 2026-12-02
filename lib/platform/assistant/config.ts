import { ApiError } from "@/lib/platform/api-error";

/**
 * Deployment-time configuration for the Console Assistant. Provider keys live in
 * the Rust agent, not here, so the Control Plane never holds a model credential.
 */
export type AssistantConfig = {
  enabled: boolean;
  agentBaseUrl: string;
  agentSecret: string;
  model: string;
  dailyTokenBudget: number;
  maxSteps: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
};

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === "") return fallback;
  return !["0", "false", "off", "no"].includes(value.trim().toLowerCase());
}

function count(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function assistantConfig(): AssistantConfig {
  return {
    enabled: flag(process.env.ADMIN_ASSISTANT_ENABLED, false),
    agentBaseUrl: (process.env.ADMIN_ASSISTANT_AGENT_URL ?? "http://ai-chat:8082").replace(
      /\/$/,
      "",
    ),
    agentSecret: process.env.ADMIN_ASSISTANT_INTERNAL_SECRET ?? "",
    model: process.env.ADMIN_ASSISTANT_MODEL ?? "",
    dailyTokenBudget: count(process.env.ADMIN_ASSISTANT_DAILY_TOKEN_BUDGET, 300_000),
    maxSteps: count(process.env.ADMIN_ASSISTANT_MAX_STEPS, 8),
    maxOutputTokens: count(process.env.ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS, 4096),
    // Must outlive the agent's own `ASSISTANT_RUN_TIMEOUT_MS` (180s), or the
    // Control Plane aborts the fetch before the agent can send its clean
    // `run_timeout` event.
    requestTimeoutMs: count(process.env.ADMIN_ASSISTANT_TIMEOUT_MS, 210_000),
  };
}

/**
 * Fails closed. A missing switch, a missing agent secret, or a missing model is
 * a configuration error, and a half-configured assistant must not accept a
 * request and then surprise the admin halfway through a stream.
 */
export function requireAssistant(): AssistantConfig {
  const config = assistantConfig();

  if (!config.enabled) {
    throw new ApiError(503, "assistant_disabled", "The Console Assistant is not enabled.");
  }
  if (!config.agentSecret) {
    throw new ApiError(
      503,
      "assistant_not_configured",
      "The Console Assistant has no internal secret configured.",
    );
  }

  return config;
}
