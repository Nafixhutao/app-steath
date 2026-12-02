import { request } from "@/lib/platform/http";
import type { AgentDiff, AgentEvent, AgentRuntimeInfo, AgentSession } from "@/lib/ai-agent/types";

/** The console's binding over `/api/ai-agent/**`. */

export type AgentStatus = {
  enabled: boolean;
  info: AgentRuntimeInfo | null;
};

export function getAgentStatus(): Promise<AgentStatus> {
  return request<AgentStatus>("/api/ai-agent/status", { cache: "no-store" });
}

export function listAgentSessions(): Promise<AgentSession[]> {
  return request<AgentSession[]>("/api/ai-agent/sessions", { cache: "no-store" });
}

export function createAgentSession(input: {
  title: string;
  repoUrl: string;
  baseRef?: string;
  branch?: string;
  model?: string;
}): Promise<AgentSession> {
  return request<AgentSession>("/api/ai-agent/sessions", { method: "POST", body: input });
}

export function getAgentSession(sessionId: string): Promise<AgentSession> {
  return request<AgentSession>(`/api/ai-agent/sessions/${encodeURIComponent(sessionId)}`, {
    cache: "no-store",
  });
}

export function deleteAgentSession(sessionId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/ai-agent/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

export function sendAgentPrompt(sessionId: string, prompt: string): Promise<{ accepted: boolean }> {
  return request<{ accepted: boolean }>(
    `/api/ai-agent/sessions/${encodeURIComponent(sessionId)}/prompt`,
    { method: "POST", body: { prompt } },
  );
}

export function interruptAgentSession(sessionId: string): Promise<{ interrupted: boolean }> {
  return request<{ interrupted: boolean }>(
    `/api/ai-agent/sessions/${encodeURIComponent(sessionId)}/interrupt`,
    { method: "POST" },
  );
}

export function getAgentDiff(sessionId: string): Promise<AgentDiff> {
  return request<AgentDiff>(`/api/ai-agent/sessions/${encodeURIComponent(sessionId)}/diff`, {
    cache: "no-store",
  });
}

/**
 * Reads the Control Plane's NDJSON stream until the server closes it or the
 * caller aborts. A reconnect starts from `after`, so no frame is lost and no
 * frame is rendered twice.
 */
export async function streamAgentEvents(input: {
  sessionId: string;
  after: number;
  signal: AbortSignal;
  onEvent: (event: AgentEvent) => void;
  onOpen?: () => void;
}): Promise<void> {
  const response = await fetch(
    `/api/ai-agent/sessions/${encodeURIComponent(input.sessionId)}/events?after=${Math.max(0, input.after)}`,
    { signal: input.signal, cache: "no-store" },
  );

  if (response.ok) input.onOpen?.();

  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(payload.error?.message ?? "The agent event stream could not be opened.");
  }
  if (!response.body) throw new Error("The agent event stream has no body.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        try {
          input.onEvent(JSON.parse(line) as AgentEvent);
        } catch {
          // A partial or unknown frame is skipped; the next one still parses.
        }
      }
      newline = buffer.indexOf("\n");
    }
  }
}
