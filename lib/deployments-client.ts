import { request } from "@/lib/platform/http";

export type DeploymentStatus =
  "queued" | "building" | "deploying" | "running" | "failed" | "cancelled";

export type DeploymentSummary = {
  id: string;
  serviceId: string;
  status: DeploymentStatus;
  commitSha: string | null;
  imageRef: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
};

export type NodeSummary = {
  id: string;
  name: string;
  status: "unknown" | "healthy" | "unhealthy";
  lastSeenAt: string | null;
  capacity: {
    dockerVersion?: string;
    buildkitAvailable?: boolean;
    cpuCount?: number;
    memoryMb?: number;
  };
};

export function listDeployments(serviceId: string): Promise<DeploymentSummary[]> {
  return request<DeploymentSummary[]>(`/api/services/${encodeURIComponent(serviceId)}/deployments`);
}

export function triggerDeployment(serviceId: string): Promise<DeploymentSummary> {
  return request<DeploymentSummary>(`/api/services/${encodeURIComponent(serviceId)}/deployments`, {
    method: "POST",
  });
}

/** Rebuilds the same commit as a past Deployment, creating a new Deployment. */
export function redeployDeployment(deploymentId: string): Promise<DeploymentSummary> {
  return request<DeploymentSummary>(
    `/api/deployments/${encodeURIComponent(deploymentId)}/redeploy`,
    { method: "POST" },
  );
}

/**
 * Starts a past Deployment's image again without rebuilding it. This is the fast
 * path back to a known-good version; the image has to still be on the node.
 */
export function rollbackDeployment(deploymentId: string): Promise<DeploymentSummary> {
  return request<DeploymentSummary>(
    `/api/deployments/${encodeURIComponent(deploymentId)}/rollback`,
    { method: "POST" },
  );
}

export type DeploymentCancelResult = {
  deployment: DeploymentSummary;
  aborted: {
    buildCancelled: boolean;
    containersRemoved: number;
    imageRemoved: boolean;
  } | null;
};

/** Cancels a Deployment that is still queued or building. */
export function cancelDeployment(deploymentId: string): Promise<DeploymentCancelResult> {
  return request<DeploymentCancelResult>(
    `/api/deployments/${encodeURIComponent(deploymentId)}/cancel`,
    { method: "POST" },
  );
}

export type BuildLog = { deployment: DeploymentSummary; lines: string[] };

export function getBuildLog(deploymentId: string): Promise<BuildLog> {
  return request<BuildLog>(`/api/deployments/${encodeURIComponent(deploymentId)}/logs`);
}

export function listNodes(): Promise<NodeSummary[]> {
  return request<NodeSummary[]>("/api/nodes");
}

export type ServiceRuntimeState = {
  serviceId: string;
  status: "running" | "restarting" | "stopped" | "absent";
  containerId: string | null;
  deploymentId: string | null;
  hostname: string | null;
  /** Docker's automatic restarts; a climbing number means a crash loop. */
  restartCount: number;
};

export type ServiceRuntimeAction = "stop" | "start" | "restart";

/** Reads whether the Service container is running, stopped, or absent. */
export function getServiceRuntime(serviceId: string): Promise<ServiceRuntimeState> {
  return request<ServiceRuntimeState>(`/api/services/${encodeURIComponent(serviceId)}/runtime`);
}

/** Runs a lifecycle action against the Service container. */
export function runServiceAction(
  serviceId: string,
  action: ServiceRuntimeAction,
): Promise<ServiceRuntimeState> {
  return request<ServiceRuntimeState>(`/api/services/${encodeURIComponent(serviceId)}/${action}`, {
    method: "POST",
  });
}

/**
 * Follows the Service's runtime log. The caller aborts the signal when the log
 * panel closes, which also stops the Node Agent from streaming.
 */
export async function streamRuntimeLog(
  serviceId: string,
  tail: number,
  onLine: (line: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(`/api/services/${encodeURIComponent(serviceId)}/logs?tail=${tail}`, {
    signal,
  });

  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(payload.error?.message ?? "Log runtime tidak bisa dibaca.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        const event = JSON.parse(line) as { message?: string };
        if (typeof event.message === "string") {
          onLine(event.message);
        }
      }
      newline = buffer.indexOf("\n");
    }
  }
}

export function serviceRuntimeLabel(status: ServiceRuntimeState["status"]): string {
  switch (status) {
    case "running":
      return "Berjalan";
    case "restarting":
      return "Crash-loop";
    case "stopped":
      return "Berhenti";
    default:
      return "Belum di-deploy";
  }
}

const STATUS_LABELS: Record<DeploymentStatus, string> = {
  queued: "Menunggu",
  building: "Build",
  deploying: "Deploy",
  running: "Berjalan",
  failed: "Gagal",
  cancelled: "Dibatalkan",
};

export function deploymentStatusLabel(status: DeploymentStatus): string {
  return STATUS_LABELS[status] ?? status;
}

/** Deployment statuses that are still moving, so the UI keeps polling. */
export function isDeploymentActive(status: DeploymentStatus): boolean {
  return status === "queued" || status === "building" || status === "deploying";
}

/** Deployment statuses a cancel can still stop. */
export function isDeploymentCancellable(status: DeploymentStatus): boolean {
  return status === "queued" || status === "building";
}

/**
 * How long a Deployment took. An unfinished Deployment has no duration yet, and
 * a queued one never started, so both answer null instead of a misleading zero.
 */
export function deploymentDuration(
  deployment: Pick<DeploymentSummary, "startedAt" | "finishedAt">,
): string | null {
  if (!deployment.startedAt || !deployment.finishedAt) return null;

  const millis =
    new Date(deployment.finishedAt).getTime() - new Date(deployment.startedAt).getTime();
  if (!Number.isFinite(millis) || millis < 0) return null;

  const seconds = Math.round(millis / 1_000);
  if (seconds < 60) return `${seconds}s`;

  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes < 60) return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}
