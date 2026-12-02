import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError } from "@/lib/platform/api";
import { pool } from "@/lib/platform/db";
import { assistantConfig } from "@/lib/platform/assistant/config";
import { executeTool, toolNames } from "@/lib/platform/assistant/tools";
import { isPlatformAdminEmail } from "@/lib/platform/platform-admin-emails";

/**
 * The only endpoint the Rust agent may call. It is not a public API: the body is
 * signed with `ASSISTANT_INTERNAL_SECRET`, which only the two containers hold, so
 * a request that reaches this route through the public tunnel still cannot read
 * anything without the secret.
 *
 * The agent never holds an admin session. Instead the signed body names the admin
 * the run belongs to, and this route re-checks that the account still exists and
 * is still on the Platform Admin allowlist. Removing someone from
 * `PLATFORM_ADMIN_EMAILS` therefore takes effect on their next tool call, not on
 * their next login.
 */

const MAX_BODY = 64 * 1024;
const CLOCK_SKEW_SECONDS = 90;

function verifySignature(
  secret: string,
  timestamp: string,
  body: string,
  signature: string,
): boolean {
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");

  const provided = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  return provided.length === wanted.length && timingSafeEqual(provided, wanted);
}

export async function POST(request: Request) {
  try {
    const config = assistantConfig();
    if (!config.enabled || !config.agentSecret) {
      throw new ApiError(503, "assistant_disabled", "The Console Assistant is not enabled.");
    }

    const body = await request.text();
    if (body.length > MAX_BODY) {
      throw new ApiError(413, "body_too_large", "Tool request is too large.");
    }

    const timestamp = request.headers.get("x-assistant-timestamp") ?? "";
    const signature = request.headers.get("x-assistant-signature") ?? "";
    const seconds = Number.parseInt(timestamp, 10);

    if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > CLOCK_SKEW_SECONDS) {
      throw new ApiError(
        401,
        "stale_request",
        "Tool request timestamp is outside the allowed window.",
      );
    }
    if (!verifySignature(config.agentSecret, timestamp, body, signature)) {
      throw new ApiError(401, "invalid_signature", "Tool request signature is invalid.");
    }

    let payload: { adminUserId?: unknown; name?: unknown; input?: unknown };
    try {
      payload = JSON.parse(body) as typeof payload;
    } catch {
      throw new ApiError(400, "invalid_body", "Invalid tool request body.");
    }

    const adminUserId = typeof payload.adminUserId === "string" ? payload.adminUserId : "";
    const name = typeof payload.name === "string" ? payload.name : "";
    if (!adminUserId || !name) {
      throw new ApiError(400, "invalid_body", "Tool request is missing adminUserId or name.");
    }

    const account = await pool.query<{ email: string }>(
      'SELECT "email" FROM "user" WHERE "id" = $1',
      [adminUserId],
    );
    const email = account.rows[0]?.email;
    if (!email || !isPlatformAdminEmail(email)) {
      throw new ApiError(403, "not_platform_admin", "This account is not a Platform Admin.");
    }

    const outcome = await executeTool(name, payload.input, {
      adminUserId,
      adminEmail: email,
    });

    return apiData(outcome);
  } catch (error) {
    if (error instanceof ApiError) return apiError(error);
    console.error("assistant tool gateway failed", error);
    return apiData({
      ok: false,
      output: JSON.stringify({ error: "tool_gateway_failed" }),
      summary: "Tool gateway failed",
      truncated: false,
      error: "tool_gateway_failed",
      available: toolNames(),
    });
  }
}
