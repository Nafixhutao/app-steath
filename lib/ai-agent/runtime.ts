import { createHmac } from "node:crypto";
import { ApiError } from "@/lib/platform/api-error";
import type { AgentDiff, AgentRuntimeInfo, AgentSession } from "./types";

/**
 * Server-only client for the Rust agent runtime.
 *
 * The runtime accepts one caller: this Control Plane. Requests are signed with
 * `AI_AGENT_RUNTIME_SECRET` over `timestamp.method.path`, and every call names
 * the Organization that owns the session. No browser cookie ever reaches the
 * runtime.
 */

const DEFAULT_TIMEOUT_MS = 30_000;

type RuntimeResponse<T> = {
  data?: T;
  error?: { code?: string; message?: string };
};

export function agentRuntimeConfig(): { baseUrl: string; secret: string } | null {
  const baseUrl = process.env.AI_AGENT_RUNTIME_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.AI_AGENT_RUNTIME_SECRET?.trim();
  if (!baseUrl || !secret) return null;
  return { baseUrl, secret };
}

export function requireAgentRuntime(): { baseUrl: string; secret: string } {
  const config = agentRuntimeConfig();
  if (!config) {
    throw new ApiError(
      503,
      "ai_agent_disabled",
      "The AI Agent runtime is not configured on this deployment.",
    );
  }
  return config;
}

export async function agentRuntimeRequest<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const config = requireAgentRuntime();
  const payload = body === undefined ? "" : JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac("sha256", config.secret)
    .update(`${timestamp}.${method}.${path}`)
    .digest("hex");

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-agent-timestamp": timestamp,
        "x-agent-signature": signature,
      },
      body: body === undefined ? undefined : payload,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError(503, "ai_agent_unavailable", "The AI Agent runtime is unavailable.");
  }

  const text = await response.text();
  let parsed: RuntimeResponse<T> = {};
  try {
    parsed = JSON.parse(text) as RuntimeResponse<T>;
  } catch {
    parsed = {};
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      parsed.error?.code ?? "ai_agent_failed",
      parsed.error?.message ?? "The AI Agent runtime rejected the request.",
    );
  }

  if (!("data" in parsed)) {
    throw new ApiError(502, "ai_agent_invalid_response", "The AI Agent runtime returned no data.");
  }

  return parsed.data as T;
}

export async function agentRuntimeInfo(): Promise<AgentRuntimeInfo> {
  return agentRuntimeRequest<AgentRuntimeInfo>("GET", "/v1/info");
}

export async function listAgentSessions(organizationId: string): Promise<AgentSession[]> {
  const data = await agentRuntimeRequest<{ sessions: AgentSession[] }>(
    "GET",
    `/v1/sessions?organizationId=${encodeURIComponent(organizationId)}`,
  );
  return data.sessions;
}

export async function getAgentSession(
  organizationId: string,
  sessionId: string,
): Promise<AgentSession> {
  const data = await agentRuntimeRequest<{ session: AgentSession }>(
    "GET",
    `/v1/sessions/${encodeURIComponent(sessionId)}?organizationId=${encodeURIComponent(organizationId)}`,
  );
  return data.session;
}

export async function createAgentSession(input: {
  organizationId: string;
  userId: string;
  title: string;
  repoUrl: string;
  baseRef: string;
  branch?: string;
  model?: string;
}): Promise<AgentSession> {
  return agentRuntimeRequest<AgentSession>("POST", "/v1/sessions", input, 60_000);
}

export async function deleteAgentSession(organizationId: string, sessionId: string): Promise<void> {
  await agentRuntimeRequest<{ deleted: boolean }>(
    "DELETE",
    `/v1/sessions/${encodeURIComponent(sessionId)}?organizationId=${encodeURIComponent(organizationId)}`,
  );
}

export async function promptAgentSession(
  organizationId: string,
  sessionId: string,
  prompt: string,
): Promise<void> {
  await agentRuntimeRequest<{ accepted: boolean }>(
    "POST",
    `/v1/sessions/${encodeURIComponent(sessionId)}/prompt`,
    { organizationId, prompt },
  );
}

export async function interruptAgentSession(
  organizationId: string,
  sessionId: string,
): Promise<void> {
  await agentRuntimeRequest<{ interrupted: boolean }>(
    "POST",
    `/v1/sessions/${encodeURIComponent(sessionId)}/interrupt`,
    { organizationId },
  );
}

export async function getAgentDiff(organizationId: string, sessionId: string): Promise<AgentDiff> {
  const data = await agentRuntimeRequest<{ diff: AgentDiff }>(
    "GET",
    `/v1/sessions/${encodeURIComponent(sessionId)}/diff?organizationId=${encodeURIComponent(organizationId)}`,
    undefined,
    60_000,
  );
  return data.diff;
}

/**
 * Opens the upstream NDJSON stream. The caller owns cancellation via `signal`.
 * Signing covers the path and query exactly as they are sent.
 */
export async function openAgentEvents(input: {
  organizationId: string;
  sessionId: string;
  after: number;
  signal: AbortSignal;
}): Promise<Response> {
  const config = requireAgentRuntime();
  const path = `/v1/sessions/${encodeURIComponent(input.sessionId)}/events?organizationId=${encodeURIComponent(
    input.organizationId,
  )}&after=${Math.max(0, input.after)}`;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac("sha256", config.secret)
    .update(`${timestamp}.GET.${path}`)
    .digest("hex");

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      headers: {
        "x-agent-timestamp": timestamp,
        "x-agent-signature": signature,
        accept: "application/x-ndjson",
      },
      signal: input.signal,
    });
  } catch {
    throw new ApiError(503, "ai_agent_unavailable", "The AI Agent runtime is unavailable.");
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new ApiError(
      response.status,
      "ai_agent_stream_failed",
      text || "The AI Agent runtime refused the event stream.",
    );
  }
  return response;
}
