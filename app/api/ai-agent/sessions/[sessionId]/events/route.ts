import { apiError, requireOrgCapability } from "@/lib/platform/api";
import { openAgentEvents } from "@/lib/ai-agent/runtime";

/**
 * Relays the runtime's cursor-based NDJSON stream to the browser. The proxy
 * keeps the session cookie out of the runtime and lets Next.js abort the
 * upstream request when the tab closes.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/ai-agent/sessions/[sessionId]/events">,
) {
  try {
    const actor = await requireOrgCapability(request.headers, "use");
    const { sessionId } = await context.params;
    const after = clampAfter(new URL(request.url).searchParams.get("after"));
    const upstream = await openAgentEvents({
      organizationId: actor.organizationId,
      sessionId,
      after,
      signal: request.signal,
    });

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

function clampAfter(value: string | null): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}
