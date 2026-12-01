import { ApiError } from "@/lib/platform/api-error";
import type { AssistantConfig } from "./config";
import { activeAssistantProvider } from "./providers";
import type { AgentEvent, AssistantModel } from "./types";

/**
 * The HTTP client for the Rust agent. It owns no domain logic: it forwards the
 * transcript and the tool schemas, and returns the event stream. Keeping every
 * database read on this side of the boundary is what lets the agent stay a
 * stateless model loop.
 */

const MAX_EVENT_LINE = 256_000;

/**
 * The gateway advertises vision for this id, but the upstream route answers
 * "I can't analyze images". Until the catalog is accurate, treat it as
 * text-only so an image turn fails loudly instead of silently losing the file.
 */
const NO_VISION_MODELS = new Set(["Laudddddd/glm-5.3-flash"]);

async function agentFetch(
  config: AssistantConfig,
  path: string,
  init: RequestInit,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${config.agentBaseUrl}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        "x-assistant-secret": config.agentSecret,
        ...(init.headers ?? {}),
      },
      signal: init.signal ?? AbortSignal.timeout(config.requestTimeoutMs),
    });
  } catch (error) {
    console.error("assistant agent unreachable", error);
    throw new ApiError(
      503,
      "assistant_unavailable",
      "The assistant service is not reachable. Check that the assistant container is running.",
    );
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error(`assistant agent ${path} responded ${response.status}`, detail.slice(0, 500));
    throw new ApiError(
      response.status === 401 ? 503 : 502,
      "assistant_agent_error",
      "The assistant service rejected the request.",
    );
  }

  return response;
}

export type ProviderCredentials = {
  baseUrl: string;
  apiKey: string;
};

function toAssistantModels(payload: { models?: AssistantModel[] }): AssistantModel[] {
  return (payload.models ?? [])
    .filter((model) => typeof model.id === "string" && Number.isFinite(model.contextWindow))
    .map((model) => ({
      ...model,
      // An older agent does not report this field; assume the model can chat.
      chat: model.chat ?? true,
      vision: (model.vision ?? false) && !NO_VISION_MODELS.has(model.id),
      reasoning: model.reasoning ?? false,
      canDisableThinking: model.canDisableThinking ?? false,
      thinkingLevels: Array.isArray(model.thinkingLevels) ? model.thinkingLevels : [],
    }));
}

/**
 * The provider configured in the Admin Console. The agent makes the upstream
 * request, so the credential is sent over the same authenticated internal link
 * as the transcript and is never stored by the agent.
 */
export async function listProviderModels(
  config: AssistantConfig,
  provider: ProviderCredentials,
): Promise<AssistantModel[]> {
  const response = await agentFetch(config, "/models", {
    method: "POST",
    body: JSON.stringify({ provider }),
  });
  return toAssistantModels((await response.json()) as { models?: AssistantModel[] });
}

export async function listModels(config: AssistantConfig): Promise<AssistantModel[]> {
  let provider: Awaited<ReturnType<typeof activeAssistantProvider>> = null;
  try {
    provider = await activeAssistantProvider();
  } catch (error) {
    // A broken sealed key must not blank the whole settings page; the provider
    // panel reports the configuration error instead.
    console.error("assistant provider could not be resolved", error);
  }

  if (provider?.source === "database") {
    return listProviderModels(config, provider);
  }

  const response = await agentFetch(config, "/models", { method: "GET" });
  return toAssistantModels((await response.json()) as { models?: AssistantModel[] });
}

export type RunInput = {
  runId: string;
  adminUserId: string;
  model: string;
  system: string;
  messages: unknown[];
  tools: unknown[];
  /** "none" disables provider thinking; low/medium/high opt into it. */
  thinking?: string;
  /** Per-run provider from the Admin Console. Omitted means the agent env. */
  provider?: ProviderCredentials;
  signal?: AbortSignal;
};

/**
 * Streams the agent's NDJSON events. A malformed line is skipped rather than
 * failing the run: one bad frame must not discard an answer the admin already
 * paid for.
 */
export async function* streamRun(
  config: AssistantConfig,
  input: RunInput,
): AsyncGenerator<AgentEvent> {
  const response = await agentFetch(config, "/runs", {
    method: "POST",
    body: JSON.stringify({
      runId: input.runId,
      adminUserId: input.adminUserId,
      model: input.model,
      system: input.system,
      messages: input.messages,
      tools: input.tools,
      thinking: input.thinking,
      maxSteps: config.maxSteps,
      maxOutputTokens: config.maxOutputTokens,
      ...(input.provider ? { provider: input.provider } : {}),
    }),
    signal: input.signal ?? AbortSignal.timeout(config.requestTimeoutMs),
  });

  if (!response.body) {
    throw new ApiError(502, "assistant_agent_error", "The assistant returned no stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");

        if (!line) continue;
        if (line.length > MAX_EVENT_LINE) continue;

        try {
          yield JSON.parse(line) as AgentEvent;
        } catch {
          // Ignore a single malformed frame.
        }
      }
    }

    const rest = buffer.trim();
    if (rest) {
      try {
        yield JSON.parse(rest) as AgentEvent;
      } catch {
        // Ignore a trailing partial frame.
      }
    }
  } finally {
    reader.releaseLock();
  }
}
