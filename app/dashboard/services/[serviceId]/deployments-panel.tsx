"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCw, ScrollText, Undo2, X } from "lucide-react";
import {
  cancelDeployment,
  deploymentDuration,
  deploymentStatusLabel,
  getBuildLog,
  isDeploymentActive,
  isDeploymentCancellable,
  listDeployments,
  listNodes,
  redeployDeployment,
  rollbackDeployment,
  triggerDeployment,
  type BuildLog,
  type DeploymentSummary,
  type NodeSummary,
} from "@/lib/services-client";
import { getError, useResource } from "@/lib/resource";
import { formatDateTime, formatRelative } from "@/lib/format";

export const deploymentCancelButtonClass = [
  "deployment-icon-btn inline-flex h-[28px] w-[28px] cursor-pointer items-center justify-center",
  "rounded-control border border-transparent bg-transparent text-ink-muted",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[1px]",
  "[&:hover:not(:disabled)]:bg-[rgba(239,95,107,0.1)] [&:hover:not(:disabled)]:text-[var(--color-danger)]",
  "disabled:cursor-not-allowed disabled:opacity-[0.4] is-danger",
].join(" ");

export const deploymentIconButtonClass = [
  "deployment-icon-btn inline-flex h-[28px] w-[28px] cursor-pointer items-center justify-center",
  "rounded-control border border-transparent bg-transparent text-ink-muted",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[1px]",
  "[&:hover:not(:disabled)]:bg-[var(--color-surface-raised)] [&:hover:not(:disabled)]:text-ink-console",
  "disabled:cursor-not-allowed disabled:opacity-[0.4]",
].join(" ");

const POLL_INTERVAL_MS = 3_000;

/** How many Deployments render before older Deployments are offered. */
const PAGE_SIZE = 10;

function shortCommit(sha: string | null): string {
  return sha ? sha.slice(0, 7) : "N/A";
}

/**
 * Deployment history and Build log for one Service, laid out as one compact
 * row per Deployment. A Deployment in flight is polled so the status and log
 * update without the user reloading the page.
 */
export function DeploymentsPanel({
  serviceId,
  canDeploy,
  canManage,
}: {
  serviceId: string;
  canDeploy: boolean;
  canManage: boolean;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<BuildLog | null>(null);
  const selectedRef = useRef<BuildLog | null>(null);
  const updateSelected = useCallback((log: BuildLog | null) => {
    selectedRef.current = log;
    setSelected(log);
  }, []);
  const [busy, setBusy] = useState(false);
  const [actingOn, setActingOn] = useState<string | null>(null);
  // Deploy, redeploy, and cancel failures share one slot next to the load error.
  const [actionError, setActionError] = useState("");
  const [visible, setVisible] = useState(PAGE_SIZE);

  const history = useResource(async () => {
    const [deployments, nodes] = await Promise.all([listDeployments(serviceId), listNodes()]);
    return { deployments, node: nodes[0] ?? null };
  }, [serviceId]);
  const deployments: DeploymentSummary[] = history.data?.deployments ?? [];
  const node: NodeSummary | null = history.data?.node ?? null;
  const loading = history.loading;

  // Poll only while something is moving, so an idle Service makes no requests.
  const active = deployments.some((deployment) => isDeploymentActive(deployment.status));
  const refreshHistory = history.refresh;
  useEffect(() => {
    if (!active) return;

    const timer = setInterval(() => {
      void refreshHistory();
      const current = selectedRef.current;
      if (!current || !isDeploymentActive(current.deployment.status)) return;
      const deploymentId = current.deployment.id;
      void getBuildLog(deploymentId)
        .then((log) => {
          // A newer selection (or Close) must not be overwritten by this poll.
          if (selectedRef.current?.deployment.id === deploymentId) updateSelected(log);
        })
        .catch(() => undefined);
    }, POLL_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [active, refreshHistory, updateSelected]);

  async function deploy() {
    setBusy(true);
    setActionError("");
    try {
      await triggerDeployment(serviceId);
      await history.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleLog(deployment: DeploymentSummary) {
    if (expandedId === deployment.id) {
      setExpandedId(null);
      updateSelected(null);
      return;
    }

    setExpandedId(deployment.id);
    updateSelected(null);
    try {
      updateSelected(await getBuildLog(deployment.id));
      setActionError("");
    } catch (cause) {
      setActionError(getError(cause));
    }
  }

  async function redeploy(deployment: DeploymentSummary) {
    setActingOn(deployment.id);
    setActionError("");
    try {
      await redeployDeployment(deployment.id);
      await history.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setActingOn(null);
    }
  }

  async function rollback(deployment: DeploymentSummary) {
    setActingOn(deployment.id);
    setActionError("");
    try {
      await rollbackDeployment(deployment.id);
      await history.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setActingOn(null);
    }
  }

  async function cancel(deployment: DeploymentSummary) {
    setActingOn(deployment.id);
    setActionError("");
    try {
      await cancelDeployment(deployment.id);
      await history.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setActingOn(null);
    }
  }

  const nodeHealthy = node?.status === "healthy";
  const latest = deployments[0];
  // The live container belongs to the newest Deployment that reached `running`,
  // so that row is the one a rollback must not offer.
  const liveDeploymentId = deployments.find((deployment) => deployment.status === "running")?.id;
  const visibleDeployments = deployments.slice(0, visible);
  const hiddenCount = deployments.length - visibleDeployments.length;

  return (
    <section
      className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
      aria-labelledby="deployments-heading"
    >
      <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
        <h2 id="deployments-heading">Deployment</h2>
        {canDeploy ? (
          <button
            className="supabase-btn-green"
            type="button"
            onClick={deploy}
            disabled={busy || !nodeHealthy || (latest ? isDeploymentActive(latest.status) : false)}
          >
            {busy ? "Memulai…" : "Deploy"}
          </button>
        ) : null}
      </div>

      {node ? (
        <p
          className={`deployment-node m-0 mb-[16px] flex max-w-[100%] flex-wrap items-center gap-[6px_10px] text-[12.5px] leading-[1.5] is-${node.status} ${node.status === "healthy" ? "text-accent" : node.status === "unhealthy" ? "text-[var(--color-warning)]" : node.status === "unknown" ? "text-[var(--color-danger)]" : "text-ink-muted"}`}
        >
          <span className="deployment-node-name inline-flex items-center gap-[6px] whitespace-nowrap">
            <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
            <span className="text-ink-muted">Node</span>
            <strong className="font-medium whitespace-nowrap text-ink-console">{node.name}</strong>
          </span>
          <span className="deployment-node-state font-medium">
            {nodeHealthy ? "sehat" : "tidak tersedia, Deployment diblokir"}
          </span>
          {node.lastSeenAt ? (
            <span className="deployment-node-time text-ink-muted tabular-nums">
              Heartbeat terakhir {formatDateTime(node.lastSeenAt)}
            </span>
          ) : null}
        </p>
      ) : (
        <p className="deployment-node m-0 mb-[16px] flex max-w-[100%] flex-wrap items-center gap-[6px_10px] text-[12.5px] leading-[1.5] text-ink-muted is-unknown">
          <span
            className="h-[6px] w-[6px] rounded-full bg-current text-[var(--color-danger)]"
            aria-hidden="true"
          />
          Belum ada Node Agent yang melapor, jadi Deployment diblokir.
        </p>
      )}

      {history.error || actionError ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {history.error || actionError}
        </p>
      ) : null}

      {loading ? (
        <p
          className="dashboard-table-empty p-[20px] text-center text-[13px] text-ink-muted"
          role="status"
        >
          Memuat Deployment…
        </p>
      ) : deployments.length === 0 ? (
        <div className="dashboard-empty-state rounded-card border border-dashed border-[var(--color-border)] px-[20px] py-[32px] text-center">
          <h3>Belum ada Deployment</h3>
          <p>Deploy Service ini untuk membangun image dari repository.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
          <div
            className="deployment-list-head grid grid-cols-[116px_92px_minmax(0,1fr)_74px_44px_68px] gap-[12px] border-b border-[var(--color-border)] bg-[var(--color-console)] px-[14px] py-[9px] text-[12px] font-normal text-ink-muted [@media(max-width:720px)]:hidden"
            aria-hidden="true"
          >
            <span>Status</span>
            <span>Commit</span>
            <span>Dimulai</span>
            <span>Durasi</span>
            <span>Log</span>
            {canManage ? <span>Aksi</span> : null}
          </div>

          <ul className="m-0 p-0 [list-style:none] [&>li+li]:border-t [&>li+li]:border-t-[var(--color-border)]">
            {visibleDeployments.map((deployment) => {
              const acting = actingOn === deployment.id;
              const open = expandedId === deployment.id;
              const logId = `deployment-log-${deployment.id}`;
              const redeployBlocked = acting || isDeploymentActive(latest?.status ?? "running");
              const statusTone =
                deployment.status === "running"
                  ? "text-accent"
                  : deployment.status === "failed"
                    ? "text-[var(--color-danger)]"
                    : ["queued", "building", "deploying"].includes(deployment.status)
                      ? "text-[var(--color-warning)]"
                      : "text-ink-muted";

              return (
                <li className="deployment-item" key={deployment.id}>
                  <div
                    className={`deployment-row grid min-h-[40px] grid-cols-[116px_92px_minmax(0,1fr)_74px_44px_68px] items-center gap-[12px] px-[14px] py-[6px] transition-colors hover:bg-[rgba(255,255,255,0.02)] [@media(max-width:720px)]:min-h-[52px] [@media(max-width:720px)]:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] [@media(max-width:720px)]:gap-[8px] [@media(max-width:720px)]:px-[12px] [@media(max-width:720px)]:py-0${open ? " bg-[rgba(255,255,255,0.02)]" : ""}`}
                  >
                    <span
                      className={`deployment-status inline-flex items-center gap-[6px] whitespace-nowrap text-[12px] font-medium is-${deployment.status} ${statusTone}`}
                    >
                      <span
                        className="deployment-dot h-[6px] w-[6px] rounded-full bg-current"
                        aria-hidden="true"
                      />
                      {deploymentStatusLabel(deployment.status)}
                    </span>
                    <code
                      className="text-[12px] text-ink-console [font-family:var(--font-console-mono)]"
                      title={deployment.commitSha ?? "N/A"}
                    >
                      {shortCommit(deployment.commitSha)}
                    </code>
                    <span
                      className="deployment-when min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[12px] text-ink-muted [@media(max-width:720px)]:text-right"
                      title={formatDateTime(deployment.startedAt ?? deployment.createdAt)}
                    >
                      {formatRelative(deployment.startedAt ?? deployment.createdAt)}
                    </span>
                    <span className="deployment-duration text-[12px] text-ink-muted tabular-nums [@media(max-width:720px)]:hidden">
                      {deploymentDuration(deployment) ?? "N/A"}
                    </span>
                    <button
                      className={deploymentIconButtonClass}
                      type="button"
                      onClick={() => void toggleLog(deployment)}
                      aria-expanded={open}
                      aria-controls={logId}
                      aria-label={`${open ? "Sembunyikan" : "Lihat"} log build untuk ${shortCommit(deployment.commitSha)}`}
                      title={open ? "Sembunyikan log build" : "Lihat log build"}
                    >
                      <ScrollText size={15} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                    {canManage ? (
                      <div className="flex justify-end gap-[2px]">
                        {deployment.imageRef && deployment.id !== liveDeploymentId ? (
                          <button
                            className={deploymentIconButtonClass}
                            type="button"
                            onClick={() => void rollback(deployment)}
                            disabled={redeployBlocked}
                            aria-label={`Rollback ke ${shortCommit(deployment.commitSha)}`}
                            title="Rollback ke image ini"
                          >
                            <Undo2 size={15} strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        ) : null}
                        <button
                          className={deploymentIconButtonClass}
                          type="button"
                          onClick={() => void redeploy(deployment)}
                          disabled={redeployBlocked}
                          aria-label={`Deploy ulang ${shortCommit(deployment.commitSha)}`}
                          title="Deploy ulang"
                        >
                          <RotateCw
                            size={15}
                            strokeWidth={1.8}
                            aria-hidden="true"
                            className={acting ? "animate-spin" : undefined}
                          />
                        </button>
                        {isDeploymentCancellable(deployment.status) ? (
                          <button
                            className={deploymentCancelButtonClass}
                            type="button"
                            onClick={() => void cancel(deployment)}
                            disabled={acting}
                            aria-label={`Batalkan Deployment ${shortCommit(deployment.commitSha)}`}
                            title="Batalkan Deployment"
                          >
                            <X size={15} strokeWidth={2} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {deployment.errorMessage ? (
                    <p
                      className="deployment-row-error m-0 overflow-hidden text-ellipsis whitespace-nowrap px-[14px] pb-[9px] pt-0 text-[12px] text-[var(--color-danger)] [@media(max-width:720px)]:px-[12px] [@media(max-width:720px)]:pb-[9px] [@media(max-width:720px)]:pt-0"
                      title={deployment.errorMessage}
                    >
                      {deployment.errorMessage}
                    </p>
                  ) : null}

                  {open ? (
                    <div
                      className="deployment-detail border-t border-[var(--color-border)] px-[14px] pb-[14px] pt-0 [@media(max-width:720px)]:px-[12px] [@media(max-width:720px)]:pb-[12px] [@media(max-width:720px)]:pt-0"
                      id={logId}
                    >
                      <dl className="deployment-meta m-0 flex flex-wrap gap-[6px_24px] px-0 py-[10px] text-[12px] [&>div]:flex [&>div]:gap-[6px] [&_code]:text-[11.5px] [&_dd]:m-0 [&_dd]:text-ink-console [&_dt]:text-ink-muted">
                        <div>
                          <dt>Dimulai</dt>
                          <dd>{formatDateTime(deployment.startedAt)}</dd>
                        </div>
                        <div>
                          <dt>Selesai</dt>
                          <dd>{formatDateTime(deployment.finishedAt)}</dd>
                        </div>
                        <div>
                          <dt>Durasi</dt>
                          <dd>{deploymentDuration(deployment) ?? "N/A"}</dd>
                        </div>
                        <div>
                          <dt>Commit</dt>
                          <dd>
                            <code>{deployment.commitSha ?? "N/A"}</code>
                          </dd>
                        </div>
                      </dl>
                      <pre className="m-0 max-h-[320px] overflow-auto whitespace-pre-wrap rounded-control border border-[var(--color-border)] bg-[var(--color-console)] p-[12px] text-[11.5px] leading-[1.6] text-ink-console [font-family:var(--font-console-mono)] [overflow-wrap:anywhere]">
                        {selected
                          ? selected.lines.length > 0
                            ? selected.lines.join("\n")
                            : "Belum ada output Build."
                          : "Memuat log build…"}
                      </pre>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {hiddenCount > 0 ? (
            <button
              className="w-full cursor-pointer border-t border-[var(--color-border)] bg-transparent p-[10px] text-[12px] text-ink-muted hover:text-ink-console"
              type="button"
              onClick={() => setVisible((count) => count + PAGE_SIZE)}
            >
              Deployment sebelumnya ({hiddenCount})
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
