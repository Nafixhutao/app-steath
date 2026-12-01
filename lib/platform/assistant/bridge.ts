import { createHmac } from "node:crypto";
import { ApiError } from "@/lib/platform/api-error";
import { assistantConfig } from "./config";

/**
 * The Control Plane's half of the assistant storage boundary.
 *
 * Sessions, authorization, and the tool schemas stay here; the rows, the daily
 * usage counters, and the sealed provider keys are owned by the Rust agent. The
 * body is signed with `ADMIN_ASSISTANT_INTERNAL_SECRET`, so a request that
 * reaches the agent's port from anywhere else cannot name an admin or read a
 * transcript.
 *
 * Nothing in this module logs the body: a provider save carries a plaintext key.
 */

const OP_TIMEOUT_MS = 20_000;

type InternalResponse<T> = {
  data?: T;
  error?: { code?: string; message?: string };
};

export async function assistantInternal<T>(
  op: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const config = assistantConfig();
  if (!config.agentSecret) {
    throw new ApiError(
      503,
      "assistant_not_configured",
      "The Console Assistant has no internal secret configured.",
    );
  }

  const payload = JSON.stringify({ op, ...body });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac("sha256", config.agentSecret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");

  let response: Response;
  try {
    response = await fetch(`${config.agentBaseUrl}/internal`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-assistant-timestamp": timestamp,
        "x-assistant-signature": signature,
      },
      body: payload,
      signal: AbortSignal.timeout(OP_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(
      503,
      "assistant_storage_unavailable",
      "The Console Assistant storage is unavailable.",
    );
  }

  const text = await response.text();
  let parsed: InternalResponse<T> = {};
  try {
    parsed = JSON.parse(text) as InternalResponse<T>;
  } catch {
    parsed = {};
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      parsed.error?.code ?? "assistant_storage_failed",
      parsed.error?.message ?? "The Console Assistant storage rejected the request.",
    );
  }

  return parsed.data as T;
}
