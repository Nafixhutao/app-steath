import { z } from "zod";
import {
  getAdminDbMetrics,
  getAdminHostMetrics,
  getAdminOverview,
  getAdminRedisMetrics,
  getAdminStatusPage,
} from "@/lib/platform/admin-read-queries";
import {
  listErrorGroups,
  listIncidents,
  listOperations,
  tailBuildLogs,
} from "@/lib/platform/admin-work-queries";
import { listAbuseReports, type AbuseStatus } from "@/lib/platform/abuse";
import { listBuildLog } from "@/lib/platform/deployment-logs";
import { listFindings } from "@/lib/platform/scans";
import { truncate } from "@/lib/platform/assistant/text";
import { redactValue } from "@/lib/platform/assistant/redact";
import { getDeploymentForAdmin, listDeploymentsForAdmin, searchAdminAccounts } from "./queries";

/**
 * The assistant's entire read surface. Every tool is a wrapper over a function
 * the console already trusts, capped before the result leaves the process.
 *
 * Rules that must hold for every entry here:
 *  - never select a credential column (`environment_variable.value`, OAuth
 *    secrets, S3 keys, session tokens);
 *  - cap rows and characters, and say `truncated: true` when capped;
 *  - return the admin page that shows the same data, so the answer is verifiable.
 */

export const MAX_OUTPUT_CHARS = 12_000;

export type ToolContext = {
  adminUserId: string;
  adminEmail: string;
};

export type ToolOutcome = {
  ok: boolean;
  /** The exact text handed to the model. */
  output: string;
  /** One line for the tool trace in the UI. */
  summary: string;
  href?: string;
  truncated: boolean;
  error?: string;
};

type Shaped = { text: string; truncated: boolean };

/**
 * Serialises a value for the model. A value that is still too large after the
 * per-tool caps is replaced by a valid JSON object with a preview, because
 * truncating raw JSON would hand the model unparseable text.
 */
export function shape(value: unknown, maxChars = MAX_OUTPUT_CHARS): Shaped {
  const text = JSON.stringify(redactValue(value));
  const original = Array.from(text).length;
  if (original <= maxChars) {
    return { text, truncated: false };
  }

  const preview = truncate(text, Math.max(maxChars - 400, 0), "");
  const shown = Array.from(preview).length;
  // A bare "truncated" reads the same for one missing row and a whole log.
  // Tool results are compact JSON (one physical line), so characters are the
  // meaningful unit here; line counts are reported where plain text is cut.
  const wrapped = JSON.stringify({
    truncated: true,
    originalCharacters: original,
    shownCharacters: shown,
    note: `This result was ${original} characters, over the ${maxChars}-character budget; only the first ${shown} characters are shown. Narrow the query (smaller limit or shorter time window) to see the rest.`,
    preview,
  });
  return { text: wrapped, truncated: true };
}

/**
 * Result budgets by tool class, mirroring `assistant-agent/src/local_tools.rs`.
 *
 * One cap cannot serve both ends: `infrastructure_health` is a snapshot the
 * model cannot narrow by re-running it, while `search_build_logs` can always be
 * re-run with a smaller window. Snapshots get 2x the base, detail and search
 * results 2/3, and compact snapshots 1/3.
 */
export function toolBudget(name: string, base = MAX_OUTPUT_CHARS): number {
  const fractions: Record<string, [number, number]> = {
    platform_overview: [1, 3],
    status_page: [1, 3],
    search_accounts: [1, 3],
    get_deployment: [2, 3],
    list_deployments: [2, 3],
    list_operations: [2, 3],
    list_error_groups: [2, 3],
    list_incidents: [2, 3],
    list_abuse_reports: [2, 3],
    list_scan_findings: [2, 3],
    search_build_logs: [2, 3],
    infrastructure_health: [2, 1],
  };
  const [numerator, denominator] = fractions[name] ?? [1, 1];
  return Math.floor((base * numerator) / denominator);
}

function clamp(value: number | undefined, fallback: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value as number), 1), max);
}

function sampleHistory<T>(history: T[], max = 24): T[] {
  if (history.length <= max) return history;
  const step = Math.ceil(history.length / max);
  return history.filter((_, index) => index % step === 0).slice(-max);
}

type ToolDefinition = {
  name: string;
  description: string;
  schema: z.ZodType;
  href: string;
  run: (
    input: never,
    context: ToolContext,
  ) => Promise<{ data: unknown; summary: string; truncated?: boolean }>;
};

const rangeLimit = {
  windowMinutes: z
    .number()
    .int()
    .min(5)
    .max(10_080)
    .optional()
    .describe("Look-back window in minutes (max 10080 = 7 days). Defaults to 1440."),
  limit: z.number().int().min(1).max(50).optional().describe("Rows to return, max 50."),
};

export const assistantTools: ToolDefinition[] = [
  {
    name: "platform_overview",
    description:
      "Platform health right now: instance status, components (api, postgres, redis, agent), operation counters, and the most recent deployments.",
    schema: z.object({}),
    href: "/admin",
    run: async () => {
      const overview = await getAdminOverview();
      return {
        data: overview,
        summary: `${overview.instance_status}; ${overview.operations.failed_jobs} failed jobs, ${overview.operations.active_deployments} active deployments`,
      };
    },
  },
  {
    name: "list_deployments",
    description:
      "List deployments across every Organization, newest first, optionally filtered by status. Use this to find a deployment id or to answer 'which deploys failed'.",
    schema: z.object({
      status: z
        .enum(["queued", "building", "deploying", "running", "failed", "cancelled"])
        .optional()
        .describe("Filter by deployment status."),
      ...rangeLimit,
    }),
    href: "/admin/runs",
    run: async (input: { status?: string; windowMinutes?: number; limit?: number }) => {
      const result = await listDeploymentsForAdmin({
        status: input.status ?? null,
        sinceMinutes: clamp(input.windowMinutes, 1440, 10_080),
        limit: clamp(input.limit, 25, 50),
      });
      const failed = result.items.filter((item) => item.status === "failed").length;
      return {
        data: {
          total: result.total,
          returned: result.items.length,
          items: result.items.map((item) => ({
            ...item,
            errorMessage: item.errorMessage ? truncate(item.errorMessage, 500) : null,
          })),
        },
        summary: `${result.items.length} of ${result.total} deployments shown${failed ? `, ${failed} failed` : ""}`,
        truncated: result.total > result.items.length,
      };
    },
  },
  {
    name: "get_deployment",
    description:
      "Read one deployment by id: status, commit, image, error message, and the tail of its build log. This is the tool for 'why did this deploy fail'.",
    schema: z.object({
      deploymentId: z.string().min(1).max(120).describe("Deployment id from list_deployments."),
    }),
    href: "/admin/runs",
    run: async (input: { deploymentId: string }) => {
      const deployment = await getDeploymentForAdmin(input.deploymentId);
      if (!deployment) {
        return {
          data: { error: "deployment_not_found", deploymentId: input.deploymentId },
          summary: "Deployment not found",
        };
      }

      const lines = await listBuildLog(deployment.id).catch(() => []);
      const tail = lines.slice(-120).map((line) => truncate(line, 400));

      return {
        data: { deployment, buildLog: { totalLines: lines.length, tail } },
        summary: `${deployment.serviceName} ${deployment.status}${deployment.errorMessage ? `: ${truncate(deployment.errorMessage, 120)}` : ""}`,
        truncated: lines.length > tail.length,
      };
    },
  },
  {
    name: "list_operations",
    description:
      "Recent operations (build, deploy, backup, and other worker jobs) with status, duration, and error. Use it for queue and worker questions.",
    schema: z.object(rangeLimit),
    href: "/admin/runs",
    run: async (input: { windowMinutes?: number; limit?: number }) => {
      const result = await listOperations({
        windowMinutes: clamp(input.windowMinutes, 1440, 10_080),
        limit: clamp(input.limit, 50, 50),
      });
      const failed = result.items.filter((item) => item.status === "failed").length;
      return {
        data: result,
        summary: `${result.items.length} operations${failed ? `, ${failed} failed` : ""}`,
      };
    },
  },
  {
    name: "list_error_groups",
    description:
      "Grouped errors from failed jobs and deployments, with occurrence counts and first/last seen. Use it to find recurring failures.",
    schema: z.object({
      windowHours: z
        .number()
        .int()
        .min(1)
        .max(720)
        .optional()
        .describe("Look-back window in hours (max 720). Defaults to 24."),
    }),
    href: "/admin/errors",
    run: async (input: { windowHours?: number }) => {
      const result = await listErrorGroups({
        windowHours: clamp(input.windowHours, 24, 720),
        from: null,
        to: null,
      });
      return {
        data: result.items.slice(0, 50),
        summary: `${result.items.length} error groups`,
        truncated: result.items.length > 50,
      };
    },
  },
  {
    name: "list_incidents",
    description: "Incidents with severity, status, affected services, and their event timeline.",
    schema: z.object({
      limit: z.number().int().min(1).max(50).optional(),
    }),
    href: "/admin/incidents",
    run: async (input: { limit?: number }, context) => {
      const result = await listIncidents(clamp(input.limit, 25, 50), context.adminEmail);
      const open = result.items.filter((item) => item.status !== "resolved").length;
      return {
        data: result.items,
        summary: `${result.items.length} incidents, ${open} unresolved`,
      };
    },
  },
  {
    name: "list_abuse_reports",
    description:
      "Abuse reports with category, status, and the reported URL. Descriptions are truncated to keep the result small.",
    schema: z.object({
      status: z.enum(["new", "triaged", "resolved", "dismissed"]).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    href: "/admin/abuse-reports",
    run: async (input: { status?: AbuseStatus; limit?: number }) => {
      const rows = await listAbuseReports(input.status);
      const limited = rows.slice(0, clamp(input.limit, 25, 50));
      const open = rows.filter((row) => row.status === "new").length;
      return {
        data: limited.map((row) => ({
          ...row,
          description: truncate(String(row.description ?? ""), 600),
          reporterEmail: null,
        })),
        summary: `${rows.length} reports, ${open} new`,
        truncated: rows.length > limited.length,
      };
    },
  },
  {
    name: "list_scan_findings",
    description:
      "Security scanner findings (Trivy/ClamAV) with severity, the affected service, deployment, and commit. Set urgentOnly for critical/high only.",
    schema: z.object({
      urgentOnly: z.boolean().optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    href: "/admin/findings",
    run: async (input: { urgentOnly?: boolean; limit?: number }) => {
      const result = await listFindings({
        urgentOnly: input.urgentOnly ?? false,
        limit: clamp(input.limit, 25, 50),
      });
      return {
        data: {
          urgent: result.urgent,
          total: result.total,
          findings: result.findings.map((finding) => ({
            ...finding,
            details: truncate(JSON.stringify(redactValue(finding.details)), 600),
          })),
        },
        summary: `${result.findings.length} findings, ${result.urgent} urgent`,
        truncated: result.total > result.findings.length,
      };
    },
  },
  {
    name: "search_accounts",
    description:
      "Find accounts by email or name (partial match). Emails come back masked; use it to answer 'does this user exist' or 'when did they sign up'.",
    schema: z.object({
      query: z.string().min(2).max(120).describe("Email or name fragment."),
      limit: z.number().int().min(1).max(20).optional(),
    }),
    href: "/admin/users",
    run: async (input: { query: string; limit?: number }) => {
      const rows = await searchAdminAccounts(input.query, clamp(input.limit, 10, 20));
      return {
        data: rows,
        summary: `${rows.length} accounts matched "${input.query}"`,
      };
    },
  },
  {
    name: "infrastructure_health",
    description:
      "Host CPU/memory/disk, PostgreSQL connections and cache hit ratio, and Redis connections and memory, with a downsampled history for trend questions.",
    schema: z.object({
      windowMinutes: z.number().int().min(5).max(1440).optional(),
    }),
    href: "/admin/infrastructure",
    run: async (input: { windowMinutes?: number }) => {
      const minutes = clamp(input.windowMinutes, 180, 1440);
      const [host, db, redis] = await Promise.all([
        getAdminHostMetrics(minutes),
        getAdminDbMetrics(minutes),
        getAdminRedisMetrics(minutes),
      ]);

      return {
        data: {
          windowMinutes: minutes,
          host: {
            current: host.current,
            history: sampleHistory(host.history),
            samples: host.history.length,
          },
          database: {
            current: db.current,
            history: sampleHistory(db.history),
            serverVersion: db.server_version,
            reachable: db.reachable,
          },
          redis: {
            current: redis.current,
            history: sampleHistory(redis.history),
            serverVersion: redis.server_version,
            reachable: redis.reachable,
          },
        },
        summary: `host ${host.current ? `${host.current.cpu_percent}% CPU` : "no samples"}, db ${db.reachable ? "reachable" : "unreachable"}, redis ${redis.reachable ? "reachable" : "unreachable"}`,
      };
    },
  },
  {
    name: "status_page",
    description:
      "The public status page: components, whether it is public, and which incidents are published.",
    schema: z.object({}),
    href: "/admin/status",
    run: async () => {
      const page = await getAdminStatusPage();
      return {
        data: page,
        summary: `${page.components.length} components, ${page.published_incidents.length} published incidents`,
      };
    },
  },
  {
    name: "search_build_logs",
    description:
      "Full-text search across all Build logs for a string such as an error code or package name. Use it when the deployment id is unknown.",
    schema: z.object({
      search: z.string().min(2).max(160),
      windowHours: z.number().int().min(1).max(720).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    href: "/admin/logs",
    run: async (input: { search: string; windowHours?: number; limit?: number }) => {
      const hours = clamp(input.windowHours, 24, 720);
      const from = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const result = await tailBuildLogs({
        from,
        to: null,
        service: null,
        search: input.search,
        limit: clamp(input.limit, 50, 100),
      });
      return {
        data: result.items.map((item) => ({
          ...item,
          message: truncate(item.message, 400),
        })),
        summary: `${result.items.length} log lines matched "${input.search}"`,
      };
    },
  },
];

const byName = new Map(assistantTools.map((tool) => [tool.name, tool]));

/** OpenAI-shaped function definitions, built from the zod schemas once. */
export function toolDefinitions(): {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}[] {
  return assistantTools.map((tool) => {
    const jsonSchema = z.toJSONSchema(tool.schema, { io: "input" }) as Record<string, unknown>;
    delete jsonSchema.$schema;
    if (!jsonSchema.type) jsonSchema.type = "object";
    return {
      type: "function" as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: jsonSchema,
      },
    };
  });
}

export function toolNames(): string[] {
  return assistantTools.map((tool) => tool.name);
}

export async function executeTool(
  name: string,
  input: unknown,
  context: ToolContext,
): Promise<ToolOutcome> {
  const tool = byName.get(name);
  if (!tool) {
    return {
      ok: false,
      output: JSON.stringify({ error: `Unknown tool: ${name}`, available: toolNames() }),
      summary: `Unknown tool ${name}`,
      truncated: false,
      error: `unknown_tool: ${name}`,
    };
  }

  const parsed = tool.schema.safeParse(input ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    return {
      ok: false,
      output: JSON.stringify({ error: "invalid_tool_input", issues }),
      summary: `Invalid input for ${name}`,
      href: tool.href,
      truncated: false,
      error: "invalid_tool_input",
    };
  }

  try {
    const result = await tool.run(parsed.data as never, context);
    const shaped = shape(result.data, toolBudget(name));
    return {
      ok: true,
      output: shaped.text,
      summary: truncate(result.summary, 160),
      href: tool.href,
      truncated: shaped.truncated || Boolean(result.truncated),
    };
  } catch (error) {
    // The model gets a generic message; the stack stays in the server log so a
    // transient database error cannot leak connection details into a chat.
    console.error(`assistant tool ${name} failed`, error);
    return {
      ok: false,
      output: JSON.stringify({
        error: "tool_failed",
        message: `${name} could not read the data right now.`,
      }),
      summary: `${name} failed`,
      href: tool.href,
      truncated: false,
      error: "tool_failed",
    };
  }
}
