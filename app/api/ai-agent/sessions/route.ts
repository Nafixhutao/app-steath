import { apiData, readJson, withOrg } from "@/lib/platform/api";
import { recordAudit } from "@/lib/platform/audit";
import { ApiError } from "@/lib/platform/api-error";
import { createAgentSession, listAgentSessions } from "@/lib/ai-agent/runtime";

const MAX_TITLE = 120;
const MAX_REPO_URL = 500;
const MAX_REF = 120;

export async function GET(request: Request) {
  return withOrg(request, "use", async (actor) => {
    return apiData(await listAgentSessions(actor.organizationId));
  });
}

/**
 * Starts a workspace-backed Codex session. The workspace is provisioned
 * asynchronously by the runtime; the response is a session in `provisioning`
 * state and the dashboard follows its events.
 */
export async function POST(request: Request) {
  return withOrg(request, "use", async (actor) => {
    const body = await readJson<{
      title?: unknown;
      repoUrl?: unknown;
      baseRef?: unknown;
      branch?: unknown;
      model?: unknown;
    }>(request);

    const repoUrl = text(body.repoUrl, MAX_REPO_URL);
    const title =
      text(body.title, MAX_TITLE) ||
      repoUrl.split("/").filter(Boolean).at(-1) ||
      "New agent session";
    const baseRef = text(body.baseRef, MAX_REF) || "main";
    const branch = text(body.branch, MAX_REF) || undefined;
    const model = text(body.model, 200) || undefined;

    if (!repoUrl) {
      throw new ApiError(400, "repo_required", "A repository URL is required.");
    }
    if (!/^https:\/\/[^\s]+\/[^\s]+$/.test(repoUrl)) {
      throw new ApiError(
        400,
        "invalid_repo_url",
        "The repository URL must be a public HTTPS clone URL.",
      );
    }

    const session = await createAgentSession({
      organizationId: actor.organizationId,
      userId: actor.userId,
      title,
      repoUrl,
      baseRef,
      branch,
      model,
    });

    await recordAudit("agent.session.created", actor.organizationId, actor.userId, undefined, {
      sessionId: session.id,
      repoUrl: session.repoUrl,
      baseRef: session.baseRef,
    });

    return apiData(session, 201);
  });
}

function text(value: unknown, limit: number): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}
