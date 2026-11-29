"use client";

import { useEffect, useRef, useState } from "react";
import {
  getServiceRuntime,
  runServiceAction,
  serviceRuntimeLabel,
  streamRuntimeLog,
  type ServiceRuntimeAction,
} from "@/lib/services-client";
import { getError, useResource } from "@/lib/resource";

import {
  dashboardLinkButtonClass,
  secondaryButtonClass,
  serviceMetaClass,
} from "@/components/ui-classes";

export const runtimeRestartButtonClass = `${secondaryButtonClass} [@media(max-width:640px)]:min-h-[44px]`;

const LOG_TAIL = 200;
const MAX_LOG_LINES = 500;

/**
 * Runtime controls for one Service: stop, start, restart, and the live container
 * log. The container is never removed here, so stopping and starting a Service
 * keeps whatever data it wrote to its writable layer and Volumes.
 */
export function RuntimePanel({
  serviceId,
  canManage,
  hostname,
}: {
  serviceId: string;
  canManage: boolean;
  hostname: string;
}) {
  const runtime = useResource(() => getServiceRuntime(serviceId), [serviceId]);
  const [busy, setBusy] = useState<ServiceRuntimeAction | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logOpen, setLogOpen] = useState(false);
  const [logError, setLogError] = useState("");
  const logRef = useRef<HTMLPreElement | null>(null);

  async function act(action: ServiceRuntimeAction) {
    setBusy(action);
    try {
      // The action returns the new state; adopt it instead of refetching.
      runtime.setData(await runServiceAction(serviceId, action));
    } catch (cause) {
      console.error(cause);
      await runtime.refresh();
    } finally {
      setBusy(null);
    }
  }

  // The log stream stays open while the panel is shown and is aborted when it
  // closes, so a Service that logs a lot does not keep a request open forever.
  const loggedServiceRef = useRef<string | null>(null);

  useEffect(() => {
    if (!logOpen) return;

    const controller = new AbortController();

    void streamRuntimeLog(
      serviceId,
      LOG_TAIL,
      (line) => {
        setLogLines((current) => {
          // A new Service (or a fresh follow) starts a new log, never mixing
          // lines from the previous stream.
          const base = loggedServiceRef.current === serviceId ? current : [];
          loggedServiceRef.current = serviceId;
          const next = [...base, line];
          return next.length > MAX_LOG_LINES ? next.slice(next.length - MAX_LOG_LINES) : next;
        });
      },
      controller.signal,
    ).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setLogError(getError(cause));
      }
    });

    return () => controller.abort();
  }, [logOpen, serviceId]);

  // Keep the newest line visible as the container writes.
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logLines]);

  const status = runtime.data?.status ?? "absent";
  const running = status === "running";
  // A crash-looping container is still deployed and can be stopped; the Start
  // button is only for a container that is actually down.
  const active = running || status === "restarting";
  const statusDot = running
    ? "bg-accent"
    : status === "restarting"
      ? "bg-[var(--color-warning)]"
      : "bg-ink-muted";

  return (
    <section
      className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
      aria-labelledby="runtime-heading"
    >
      <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
        <h2 id="runtime-heading">Runtime</h2>
        {canManage ? (
          <div className="runtime-actions flex flex-wrap items-center gap-[8px]">
            <button
              className="supabase-btn-green"
              type="button"
              onClick={() => void act(active ? "stop" : "start")}
              disabled={busy !== null || runtime.loading || status === "absent"}
            >
              {busy === "stop"
                ? "Menghentikan…"
                : busy === "start"
                  ? "Menjalankan…"
                  : active
                    ? "Hentikan"
                    : "Jalankan"}
            </button>
            <button
              className={runtimeRestartButtonClass}
              type="button"
              onClick={() => void act("restart")}
              disabled={busy !== null || runtime.loading || !running}
            >
              {busy === "restart" ? "Memulai ulang…" : "Mulai ulang"}
            </button>
          </div>
        ) : null}
      </div>

      {runtime.error ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {runtime.error}
        </p>
      ) : null}

      <dl className={serviceMetaClass}>
        <div>
          <dt>Container</dt>
          <dd className="inline-flex items-center gap-[6px]">
            <span className={`h-[6px] w-[6px] rounded-full ${statusDot}`} aria-hidden="true" />
            {runtime.loading ? "Memeriksa…" : serviceRuntimeLabel(status)}
          </dd>
        </div>
        <div>
          <dt>Subdomain platform</dt>
          <dd>
            {active ? (
              <a
                className="text-[12px] text-ink-console no-underline [overflow-wrap:anywhere] [font-family:var(--font-console-mono)] hover:text-accent"
                href={`https://${hostname}`}
                target="_blank"
                rel="noreferrer"
              >
                https://{hostname}
              </a>
            ) : (
              <span>{hostname} (tidak aktif)</span>
            )}
          </dd>
        </div>
        {runtime.data && runtime.data.restartCount > 0 ? (
          <div>
            <dt>Restart otomatis</dt>
            <dd>
              {runtime.data.restartCount}× otomatis
              {status === "restarting" ? " (menunggu percobaan berikutnya)" : ""}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Container ID</dt>
          <dd>
            <code>{runtime.data?.containerId ? runtime.data.containerId.slice(0, 12) : "N/A"}</code>
          </dd>
        </div>
      </dl>

      {status === "absent" && !runtime.loading ? (
        <p className="dashboard-table-empty p-[20px] text-center text-[13px] text-ink-muted">
          Service ini belum punya container. Deploy untuk memulainya.
        </p>
      ) : null}

      <div className="mt-[16px] border-t border-[var(--color-border)] pt-[14px]">
        <div className="flex flex-wrap items-center justify-between gap-[8px]">
          <h3 className="m-0 text-[13px] font-medium text-ink-console">Log runtime</h3>
          <button
            className={dashboardLinkButtonClass}
            type="button"
            onClick={() => {
              setLogError("");
              if (!logOpen) {
                loggedServiceRef.current = null;
                setLogLines([]);
              }
              setLogOpen(!logOpen);
            }}
            disabled={status === "absent"}
          >
            {logOpen ? "Berhenti mengikuti" : "Ikuti log"}
          </button>
        </div>
        {logError ? (
          <p
            className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
            role="alert"
          >
            {logError}
          </p>
        ) : null}
        {logOpen ? (
          <pre
            ref={logRef}
            aria-live="polite"
            className="m-0 mt-[10px] max-h-[320px] overflow-auto whitespace-pre-wrap rounded-control border border-[var(--color-border)] bg-[var(--color-console)] p-[12px] text-[11.5px] leading-[1.6] text-ink-console [font-family:var(--font-console-mono)] [overflow-wrap:anywhere]"
          >
            {logLines.length > 0 ? logLines.join("\n") : "Menunggu output…"}
          </pre>
        ) : (
          <p className="dashboard-table-empty p-[20px] text-center text-[13px] text-ink-muted">
            Ikuti log untuk melihat apa yang ditulis container.
          </p>
        )}
      </div>
    </section>
  );
}
