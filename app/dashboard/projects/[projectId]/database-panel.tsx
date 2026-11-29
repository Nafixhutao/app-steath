"use client";

import { useCallback, useState } from "react";
import {
  Database,
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  Eye,
  EyeOff,
  AlertTriangle,
  Loader2,
  Globe,
} from "lucide-react";
import {
  createProjectDatabase,
  databaseEngineLabel,
  deleteProjectDatabase,
  disableProjectDatabaseProxy,
  enableProjectDatabaseProxy,
  getProjectDatabase,
  revealProjectDatabasePassword,
  rotateProjectDatabaseCredentials,
  startPhpMyAdminSession,
  type DatabaseEngine,
  type DatabaseStatus,
  type DatabaseSummary,
} from "@/lib/databases-client";
import { getError, useResource } from "@/lib/resource";
import { formatDateTime } from "@/lib/format";
import { useToast } from "@/components/toast-context";
import { CredentialRow, PasswordRow } from "./database-credentials";

import {
  dangerButtonClass,
  dangerSecondaryButtonClass,
  secondaryButtonClass,
} from "@/components/ui-classes";

export const squareIconButtonClass = [
  "bg-[var(--color-surface)] hover:bg-[var(--color-surface-raised)] inline-flex items-center justify-center",
  "w-[32px] h-[32px] rounded-control-sm border border-[var(--color-border)] text-ink-muted cursor-pointer",
  "[transition:background-color_120ms,color_120ms,border-color_120ms] hover:text-ink [&:hover:not(:disabled)]:border-[#3e443e]",
].join(" ");

const DATABASE_STATUS_LABELS: Record<DatabaseStatus, string> = {
  provisioning: "Menyiapkan",
  running: "Berjalan",
  stopped: "Berhenti",
  failed: "Gagal",
};

function databaseStatusTone(status: DatabaseStatus): string {
  if (status === "running") return "text-accent";
  if (status === "failed") return "text-[var(--color-danger)]";
  if (status === "stopped") return "text-ink-muted";
  return "text-[var(--color-warning)]";
}

const fieldLabelClass = "mb-[6px] block text-[12.5px]! text-ink-muted!";
const inputClass = [
  "w-full h-[36px] py-0 px-[12px] rounded-control border border-[var(--color-border)]",
  "bg-[var(--color-surface)] text-[13px] text-ink outline-none",
  "[transition:border-color_150ms] focus:border-[var(--color-accent)]",
].join(" ");
const cardClass =
  "rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden";
const cardHeaderClass = "border-b border-[var(--color-border)] px-[20px] py-[16px]";

function usageLabel(database: DatabaseSummary): string {
  if (database.usageMb === null) {
    return "0 MB dari " + database.storageLimitMb + " MB";
  }

  return `${database.usageMb} MB dari ${database.storageLimitMb} MB`;
}

/**
 * The two engines the platform offers. MySQL cannot be reached through the TCP
 * proxy PostgreSQL uses, so it always comes with phpMyAdmin; the card below
 * says so before the user commits, because the engine cannot be changed later.
 */
const ENGINE_CHOICES: Array<{
  id: DatabaseEngine;
  name: string;
  version: string;
  note: string;
  client: string;
}> = [
  {
    id: "postgres",
    name: "PostgreSQL",
    version: "16",
    note: "Default. Fitur SQL lengkap dengan proxy TLS publik untuk klien eksternal.",
    client: "Proxy publik",
  },
  {
    id: "mysql",
    name: "MySQL",
    version: "8",
    note: "Engine yang paling sering dipakai aplikasi PHP.",
    client: "Termasuk phpMyAdmin",
  },
];

export function DatabasePanel({
  projectId,
  projectName,
  canManage,
  onChanged,
}: {
  projectId: string;
  projectName: string;
  canManage: boolean;
  /**
   * Tells the Project header to re-read the summary. The header names the
   * Database engine, and only this panel knows when that changes.
   */
  onChanged?: () => void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [engine, setEngine] = useState<DatabaseEngine>("postgres");
  const [confirmation, setConfirmation] = useState("");
  const [allowlistDraft, setAllowlistDraft] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [revealPrivateUri, setRevealPrivateUri] = useState(false);
  const [revealPublicUri, setRevealPublicUri] = useState(false);
  const [copiedPrivate, setCopiedPrivate] = useState(false);
  const [copiedPublic, setCopiedPublic] = useState(false);
  /** Which credential row last copied, so its icon can show a tick. */
  const [copiedCredential, setCopiedCredential] = useState<string | null>(null);
  const [pmaSigningIn, setPmaSigningIn] = useState(false);
  const [credentialError, setCredentialError] = useState("");

  const panel = useResource(
    useCallback(async () => {
      const result = await getProjectDatabase(projectId);
      return { database: result.database, needsRedeploy: result.needsRedeploy };
    }, [projectId]),
    [projectId],
  );
  const database: DatabaseSummary | null = panel.data?.database ?? null;
  const redeployNeeded = panel.data?.needsRedeploy ?? false;
  const loading = panel.loading;
  const allowlist =
    allowlistDraft ?? (database?.proxy.enabled ? database.proxy.allowlist.join("\n") : "");
  /** The internal address a Service in this Project dials, with its port. */
  const databaseHost = `db:${database?.engine === "mysql" ? "3306" : "5432"}`;

  function copyText(text: string, type: "private" | "public") {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        if (type === "private") {
          setCopiedPrivate(true);
          setTimeout(() => setCopiedPrivate(false), 2000);
        } else {
          setCopiedPublic(true);
          setTimeout(() => setCopiedPublic(false), 2000);
        }
        toast.success("URI koneksi disalin", "Siap ditempel ke Environment Variable.");
      });
    }
  }

  /**
   * Copies one credential and ticks its row for 1.5 seconds. The value is the
   * full one, even when the row shows a shortened form.
   */
  function copyCredential(label: string, value: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedCredential(label);
      setTimeout(() => {
        setCopiedCredential((current) => (current === label ? null : current));
      }, 1500);
    });
  }

  /**
   * Opens phpMyAdmin already signed in. The API mints a one-time link on the
   * phpMyAdmin host, which logs in server-side and returns the session cookie.
   *
   * The tab is opened synchronously, because a `window.open` that follows an
   * `await` is no longer tied to the click and mobile browsers block it. It is
   * opened with `about:blank`, then navigated by the opener once the link arrives:
   * with `noopener` the opener keeps no handle on the new window, so the URL is
   * set from a script in this page instead of by `tab.location`.
   */
  async function openPhpMyAdmin() {
    setPmaSigningIn(true);
    setCredentialError("");

    const tab = window.open("about:blank", "_blank");
    try {
      const session = await startPhpMyAdminSession(projectId);
      if (tab && !tab.closed) {
        // `noopener` is not used above for exactly this reason: a handle is
        // needed to send the new tab to the signed-in URL. The URL is
        // same-origin-safe (the platform's own phpMyAdmin host) and carries a
        // one-time token, and the opener relationship is then severed.
        tab.opener = null;
        tab.location.replace(session.url);
      } else {
        // The popup was blocked; navigating the current tab still signs in, and
        // the browser's Back button returns to the dashboard.
        window.location.assign(session.url);
      }
    } catch (cause) {
      tab?.close();
      setCredentialError(getError(cause));
    } finally {
      setPmaSigningIn(false);
    }
  }

  async function create() {
    setBusy(true);
    setActionError("");
    try {
      const created = await createProjectDatabase(projectId, { engine });
      await panel.refresh();
      onChanged?.();
      toast.success(
        `${created.engine === "mysql" ? "MySQL" : "PostgreSQL"} Database dibuat`,
        created.phpMyAdmin.enabled
          ? "Jaringan privat, storage, dan phpMyAdmin terpasang."
          : "Jaringan privat dan storage terpasang.",
      );
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function rotate() {
    if (
      !window.confirm(
        "Rotasi password Database? Service yang berjalan tetap memakai URL lama sampai di-deploy ulang.",
      )
    ) {
      return;
    }

    setBusy(true);
    setActionError("");
    try {
      await rotateProjectDatabaseCredentials(projectId);
      await panel.refresh();
      toast.success(
        "Kredensial dirotasi",
        "Deploy ulang Service untuk menyuntikkan DATABASE_URL baru.",
      );
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      await deleteProjectDatabase(projectId, confirmation);
      setConfirmation("");
      await panel.refresh();
      onChanged?.();
      toast.success("Database dihapus", "Instance Database dan Volume disk dihapus.");
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  function parseAllowlist(value: string): string[] {
    return value
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }

  async function enableProxy() {
    setBusy(true);
    setActionError("");
    try {
      await enableProjectDatabaseProxy(projectId, parseAllowlist(allowlist));
      await panel.refresh();
      setAllowlistDraft(null);
      toast.success("Proxy publik aktif", "Port publik aktif dengan penegakan TLS.");
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function disableProxy() {
    if (!window.confirm("Nonaktifkan proxy publik? Port publik akan dicabut segera.")) {
      return;
    }

    setBusy(true);
    setActionError("");
    try {
      await disableProjectDatabaseProxy(projectId);
      await panel.refresh();
      toast.success("Proxy publik nonaktif", "Endpoint publik dicabut.");
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-[16px]">
        <div
          className="min-h-[120px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px]"
          aria-hidden="true"
        >
          <div className="mb-4 h-5 w-48 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          <div className="grid grid-cols-4 gap-4">
            <div className="h-12 animate-pulse rounded bg-[var(--color-surface-raised)]" />
            <div className="h-12 animate-pulse rounded bg-[var(--color-surface-raised)]" />
            <div className="h-12 animate-pulse rounded bg-[var(--color-surface-raised)]" />
            <div className="h-12 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-[16px]">
      {redeployNeeded && (
        <div
          className="flex items-start gap-[8px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[14px] py-[12px] text-[13px] leading-[1.5] text-ink-console"
          role="status"
        >
          <span
            className="mt-[6px] h-[6px] w-[6px] shrink-0 rounded-full bg-[var(--color-warning)]"
            aria-hidden="true"
          />
          <span>
            Perubahan Database tersimpan tetapi belum aktif. Deploy ulang Service di Project ini
            untuk menerapkannya.
          </span>
        </div>
      )}

      {panel.error || actionError ? (
        <div
          className="rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          <span>{panel.error || actionError}</span>
          {panel.error ? (
            <span className="mt-[4px] block text-[12px] text-ink-muted">Coba lagi.</span>
          ) : null}
        </div>
      ) : null}

      {!database ? (
        /* Empty State */
        <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-[var(--color-border)] px-[24px] py-[56px] text-center">
          <div
            className="flex h-[44px] w-[44px] items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)]"
            aria-hidden="true"
          >
            <Database className="h-6 w-6 text-accent" strokeWidth={1.5} />
          </div>
          <h3 className="mt-[12px] mb-0 text-[14px] font-medium text-ink">
            Belum ada Database di Project ini
          </h3>
          <p className="mt-[4px] mb-0 max-w-[460px] text-[12.5px] leading-[1.5] text-ink-muted">
            Setiap Project berhak atas satu Database privat. Service di dalam Project otomatis
            menerima <code className="font-mono text-[11.5px] text-ink-console">DATABASE_URL</code>{" "}
            yang aman.
          </p>

          {canManage && (
            <>
              <p className="mt-[20px] mb-[8px] text-[12px] text-ink-muted">Pilih engine</p>
              <div
                className="db-engine-choice grid w-full max-w-[520px] grid-cols-2 gap-[10px] text-left [@media(max-width:480px)]:grid-cols-1"
                role="radiogroup"
                aria-label="Engine Database"
              >
                {ENGINE_CHOICES.map((choice) => {
                  const selected = engine === choice.id;
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`db-engine-option flex cursor-pointer flex-col gap-[4px] rounded-card border px-[14px] py-[12px] text-left [transition:border-color_150ms,background-color_150ms] disabled:cursor-not-allowed disabled:opacity-60 ${
                        selected
                          ? "border-[var(--color-accent)] bg-[var(--color-surface-raised)]"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[#3e443e]"
                      }`}
                      onClick={() => setEngine(choice.id)}
                      disabled={busy}
                    >
                      <span className="text-[13px] font-medium text-ink">
                        {choice.name} {choice.version}
                      </span>
                      <span className="text-[11.5px] leading-[1.45] text-ink-muted">
                        {choice.note}
                      </span>
                      <span className="mt-[2px] self-start text-[11px] text-ink-muted">
                        {choice.client}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="supabase-btn-green mt-[16px]"
                onClick={() => void create()}
                disabled={busy}
              >
                {busy ? (
                  <>
                    <Loader2
                      className="mr-[6px] h-4 w-4 animate-spin"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    Membuat…
                  </>
                ) : (
                  <>
                    <Database className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    {engine === "mysql" ? "Buat Database MySQL" : "Buat Database PostgreSQL"}
                  </>
                )}
              </button>
            </>
          )}
        </div>
      ) : (
        /* Database Overview */
        <>
          {/* Metrics Overview Card */}
          <section className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px]">
            <div className="mb-[16px] flex flex-wrap items-center justify-between gap-[12px]">
              <div className="flex items-center gap-[10px]">
                <div
                  className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control bg-[var(--color-surface-raised)]"
                  aria-hidden="true"
                >
                  <Database className="h-4 w-4 text-accent" strokeWidth={1.5} />
                </div>
                <div>
                  <h3 className="m-0 text-[14px] font-medium text-ink">
                    {databaseEngineLabel(database.engine, database.version)}
                  </h3>
                  <p className="mt-[2px] mb-0 font-mono text-[11.5px] text-ink-muted">
                    {database.username}@{database.databaseName}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-[14px]">
                <span
                  className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${databaseStatusTone(database.status)}`}
                >
                  <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
                  {DATABASE_STATUS_LABELS[database.status] ?? database.status}
                </span>
                <span
                  className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${
                    database.healthy ? "text-accent" : "text-[var(--color-danger)]"
                  }`}
                >
                  <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
                  {database.healthy ? "Sehat" : "Tidak tersedia"}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-[16px] border-t border-[var(--color-border)] pt-[16px] sm:grid-cols-3">
              <div className="flex flex-col">
                <span className="mb-[4px] text-[11.5px] text-ink-muted">Penyimpanan disk</span>
                <span className="font-mono text-[12.5px] tabular-nums text-ink-console">
                  {usageLabel(database)}
                </span>
                <div className="mt-[6px] h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-surface-raised)]">
                  <div
                    className="h-full rounded-full bg-accent [transition:width_300ms_ease]"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(((database.usageMb ?? 0) / database.storageLimitMb) * 100),
                      )}%`,
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-col">
                <span className="mb-[4px] text-[11.5px] text-ink-muted">Jaringan</span>
                <span className="flex items-center gap-[6px] text-[13px] font-medium text-ink">
                  <ShieldCheck
                    className="h-3.5 w-3.5 text-accent"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>Jaringan privat</span>
                </span>
                <span className="mt-[4px] text-[11px] text-ink-muted">
                  Host{" "}
                  <span className="font-mono">
                    db:{database.engine === "mysql" ? "3306" : "5432"}
                  </span>
                </span>
              </div>

              <div className="flex flex-col">
                <span className="mb-[4px] text-[11.5px] text-ink-muted">Dibuat</span>
                <span className="text-[12.5px] tabular-nums text-ink-console">
                  {formatDateTime(database.createdAt)}
                </span>
                <span className="mt-[4px] text-[11px] text-ink-muted">Backup harian aktif</span>
              </div>
            </div>
          </section>

          {/* Connection URI Card */}
          <section className={cardClass}>
            <div
              className={`${cardHeaderClass} flex flex-wrap items-center justify-between gap-[12px]`}
            >
              <div>
                <h3 className="m-0 text-[14px] font-medium text-ink">Connection string privat</h3>
                <p className="mt-[4px] mb-0 text-[12px] leading-[1.5] text-ink-muted">
                  Bisa diakses langsung dari Service di Project ini lewat{" "}
                  <code className="font-mono text-[11.5px] text-ink-console">
                    db:{database.engine === "mysql" ? "3306" : "5432"}
                  </code>
                  . Disuntikkan otomatis sebagai{" "}
                  <code className="font-mono text-[11.5px] text-ink-console">DATABASE_URL</code>.
                </p>
              </div>

              {canManage && (
                <button
                  type="button"
                  className={`${secondaryButtonClass} text-xs`}
                  onClick={() => void rotate()}
                  disabled={busy}
                >
                  <RefreshCw
                    className={`mr-[6px] h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>Rotasi password</span>
                </button>
              )}
            </div>

            <div className="space-y-[16px] p-[20px]">
              {database.connectionString ? (
                <div className="flex items-center justify-between gap-[10px] rounded-control border border-[var(--color-border)] bg-[var(--color-console)] px-[12px] py-[8px]">
                  <div className="flex-1 select-all overflow-x-auto font-mono text-[12px] text-ink-console">
                    {revealPrivateUri
                      ? database.connectionString
                      : database.connectionString.replace(/:([^:@]+)@/, ":••••••••@")}
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-[6px]">
                    <button
                      type="button"
                      className={squareIconButtonClass}
                      onClick={() => setRevealPrivateUri((prev) => !prev)}
                      title={revealPrivateUri ? "Sembunyikan password" : "Tampilkan password"}
                      aria-label="Ubah visibilitas password"
                    >
                      {revealPrivateUri ? (
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={1.5} />
                      ) : (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
                      )}
                    </button>
                    <button
                      type="button"
                      className={squareIconButtonClass}
                      onClick={() => copyText(database.connectionString ?? "", "private")}
                      title="Salin connection string"
                      aria-label="Salin connection string"
                    >
                      {copiedPrivate ? (
                        <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                      ) : (
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="m-0 text-[12px] text-ink-muted">
                  Hanya owner atau admin yang bisa melihat connection string privat ini.
                </p>
              )}

              {database.engine === "postgres" ? (
                <div className="flex flex-col overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-console)]">
                  <CredentialRow
                    label="Host"
                    value={databaseHost}
                    onCopy={copyCredential}
                    copied={copiedCredential === "Host"}
                  />
                  <CredentialRow
                    label="Database"
                    value={database.databaseName}
                    onCopy={copyCredential}
                    copied={copiedCredential === "Database"}
                  />
                  <CredentialRow
                    label="User"
                    value={database.username}
                    onCopy={copyCredential}
                    copied={copiedCredential === "User"}
                  />
                  {canManage ? (
                    <PasswordRow
                      fetchPassword={() =>
                        revealProjectDatabasePassword(projectId).then((r) => r.password)
                      }
                      onCopied={(value) => copyCredential("Password", value)}
                      onError={setCredentialError}
                      copied={copiedCredential === "Password"}
                    />
                  ) : (
                    <div className="flex min-w-0 flex-col gap-[4px] px-[14px] py-[12px] [&:not(:first-child)]:border-t [&:not(:first-child)]:border-[var(--color-border)] [@media(max-width:400px)]:px-[12px] [@media(max-width:400px)]:py-[10px]">
                      <span className="text-[11.5px] text-ink-muted">Password</span>
                      <span className="min-w-0 text-[12px] leading-[1.5] text-ink-muted">
                        Hanya owner atau admin
                      </span>
                    </div>
                  )}
                </div>
              ) : null}

              {credentialError && database.engine === "postgres" ? (
                <p className="mt-0 mb-0 text-[11.5px] text-[#ff8a93]" role="alert">
                  <AlertTriangle
                    className="mr-[4px] inline h-3 w-3"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  {credentialError}
                </p>
              ) : null}
            </div>
          </section>

          {/* phpMyAdmin Card (MySQL only) */}
          {database.phpMyAdmin.enabled ? (
            <section className={cardClass}>
              <div
                className={`${cardHeaderClass} flex flex-wrap items-center justify-between gap-[12px]`}
              >
                <div>
                  <div className="flex items-center gap-[8px]">
                    <Globe
                      className="h-4 w-4 text-ink-muted"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <h3 className="m-0 text-[14px] font-medium text-ink">phpMyAdmin</h3>
                  </div>
                  <p className="mt-[4px] mb-0 text-[12px] leading-[1.5] text-ink-muted">
                    Klien browser untuk Database ini, disajikan di Domain Platform lewat HTTPS. Ia
                    menjangkau MySQL melalui jaringan privat Project.
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${
                    database.phpMyAdmin.ready ? "text-accent" : "text-[var(--color-warning)]"
                  }`}
                >
                  <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
                  {database.phpMyAdmin.ready ? "Siap" : "Memulai"}
                </span>
              </div>

              <div className="space-y-[16px] p-[20px]">
                {database.phpMyAdmin.url ? (
                  <>
                    <button
                      type="button"
                      className="supabase-btn-green"
                      onClick={() => void openPhpMyAdmin()}
                      disabled={pmaSigningIn}
                    >
                      {pmaSigningIn ? (
                        <Loader2
                          className="mr-[6px] h-4 w-4 animate-spin"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : (
                        <Globe className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      )}
                      {pmaSigningIn ? "Masuk…" : "Buka phpMyAdmin"}
                    </button>

                    {credentialError ? (
                      <p className="m-0 text-[11.5px] text-[#ff8a93]" role="alert">
                        <AlertTriangle
                          className="mr-[4px] inline h-3 w-3"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        {credentialError}
                      </p>
                    ) : null}

                    <div className="flex flex-col overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-console)]">
                      <CredentialRow
                        label="Host"
                        value={databaseHost}
                        onCopy={copyCredential}
                        copied={copiedCredential === "Host"}
                      />
                      <CredentialRow
                        label="Database"
                        value={database.databaseName}
                        onCopy={copyCredential}
                        copied={copiedCredential === "Database"}
                      />
                      <CredentialRow
                        label="User"
                        value={database.username}
                        onCopy={copyCredential}
                        copied={copiedCredential === "User"}
                      />
                      {canManage ? (
                        <PasswordRow
                          fetchPassword={() =>
                            revealProjectDatabasePassword(projectId).then((r) => r.password)
                          }
                          onCopied={(value) => copyCredential("Password", value)}
                          onError={setCredentialError}
                          copied={copiedCredential === "Password"}
                        />
                      ) : (
                        <div className="flex min-w-0 flex-col gap-[4px] px-[14px] py-[12px] [&:not(:first-child)]:border-t [&:not(:first-child)]:border-[var(--color-border)] [@media(max-width:400px)]:px-[12px] [@media(max-width:400px)]:py-[10px]">
                          <span className="text-[11.5px] text-ink-muted">Password</span>
                          <span className="min-w-0 text-[12px] leading-[1.5] text-ink-muted">
                            Hanya owner atau admin
                          </span>
                        </div>
                      )}
                    </div>

                    <p className="m-0 text-[11px] leading-[1.5] text-ink-muted">
                      Masuk di sini hanya dengan kredensial di atas; halaman ini dipakai bersama
                      oleh setiap Database MySQL di platform.
                    </p>
                  </>
                ) : (
                  <p className="m-0 text-[12px] text-ink-muted">
                    Alamat phpMyAdmin belum dialokasikan. Deploy ulang Database untuk menyelesaikan
                    penyiapan.
                  </p>
                )}
              </div>
            </section>
          ) : null}

          {/* Public Proxy Card (PostgreSQL only) */}
          {database.engine === "postgres" ? (
            <section className={cardClass}>
              <div
                className={`${cardHeaderClass} flex flex-wrap items-center justify-between gap-[12px]`}
              >
                <div>
                  <div className="flex items-center gap-[8px]">
                    <Globe
                      className="h-4 w-4 text-ink-muted"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <h3 className="m-0 text-[14px] font-medium text-ink">
                      Proxy publik (akses eksternal)
                    </h3>
                  </div>
                  <p className="mt-[4px] mb-0 text-[12px] leading-[1.5] text-ink-muted">
                    {database.proxy.enabled
                      ? `Proxy aktif di port publik ${database.proxy.port}. Terenkripsi TLS dengan allowlist CIDR ketat.`
                      : "Nonaktif. Database ini tidak bisa dijangkau dari luar jaringan privat."}
                  </p>
                </div>

                <span
                  className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${
                    database.proxy.enabled ? "text-accent" : "text-ink-muted"
                  }`}
                >
                  <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
                  {database.proxy.enabled ? "Aktif" : "Nonaktif"}
                </span>
              </div>

              <div className="space-y-[16px] p-[20px]">
                {canManage ? (
                  <>
                    <div>
                      <label htmlFor="proxy-cidrs-input" className={fieldLabelClass}>
                        Allowlist CIDR (satu per baris, mis.{" "}
                        <code className="font-mono text-[11.5px]">0.0.0.0/0</code> atau{" "}
                        <code className="font-mono text-[11.5px]">198.51.100.1/32</code>)
                      </label>
                      <textarea
                        id="proxy-cidrs-input"
                        value={allowlist}
                        onChange={(e) => setAllowlistDraft(e.target.value)}
                        placeholder="0.0.0.0/0"
                        rows={3}
                        spellCheck={false}
                        className="w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] py-[8px] font-mono text-[12px] leading-[1.5] text-ink outline-none [transition:border-color_150ms] focus:border-[var(--color-accent)]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-[8px]">
                      <button
                        type="button"
                        className="supabase-btn-green"
                        onClick={() => void enableProxy()}
                        disabled={busy}
                      >
                        {database.proxy.enabled ? "Perbarui allowlist" : "Aktifkan proxy publik"}
                      </button>

                      {database.proxy.enabled && (
                        <button
                          type="button"
                          className={dangerSecondaryButtonClass}
                          onClick={() => void disableProxy()}
                          disabled={busy}
                        >
                          Nonaktifkan proxy
                        </button>
                      )}
                    </div>

                    {database.proxy.enabled && database.proxy.connectionString && (
                      <div>
                        <span className="mb-[6px] block text-[12.5px] text-ink-muted">
                          URI koneksi publik
                        </span>
                        <div className="flex items-center justify-between gap-[10px] rounded-control border border-[var(--color-border)] bg-[var(--color-console)] px-[12px] py-[8px]">
                          <div className="flex-1 select-all overflow-x-auto font-mono text-[12px] text-ink-console">
                            {revealPublicUri
                              ? database.proxy.connectionString
                              : database.proxy.connectionString.replace(/:([^:@]+)@/, ":••••••••@")}
                          </div>
                          <div className="flex flex-shrink-0 items-center gap-[6px]">
                            <button
                              type="button"
                              className={squareIconButtonClass}
                              onClick={() => setRevealPublicUri((prev) => !prev)}
                              title={
                                revealPublicUri ? "Sembunyikan password" : "Tampilkan password"
                              }
                              aria-label="Ubah visibilitas password publik"
                            >
                              {revealPublicUri ? (
                                <EyeOff className="h-3.5 w-3.5" strokeWidth={1.5} />
                              ) : (
                                <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
                              )}
                            </button>
                            <button
                              type="button"
                              className={squareIconButtonClass}
                              onClick={() =>
                                copyText(database.proxy.connectionString ?? "", "public")
                              }
                              title="Salin connection string publik"
                              aria-label="Salin connection string publik"
                            >
                              {copiedPublic ? (
                                <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                              ) : (
                                <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="m-0 text-[12px] text-ink-muted">
                    Hanya owner atau admin yang bisa mengelola proxy publik atau melihat kredensial
                    koneksinya.
                  </p>
                )}
              </div>
            </section>
          ) : (
            <section className={cardClass}>
              <div className="px-[20px] py-[16px]">
                <div className="flex items-center gap-[8px]">
                  <Globe className="h-4 w-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
                  <h3 className="m-0 text-[14px] font-medium text-ink">Akses eksternal</h3>
                </div>
                <p className="mt-[4px] mb-0 text-[12px] leading-[1.5] text-ink-muted">
                  Database MySQL dijangkau lewat phpMyAdmin di atas. Proxy publik TCP hanya tersedia
                  untuk PostgreSQL karena ia meneruskan stream TLS yang tidak dipakai MySQL.
                </p>
              </div>
            </section>
          )}

          {/* Delete Database Danger Zone */}
          {canManage && (
            <section className="overflow-hidden rounded-card border border-[rgba(239,95,107,0.28)] bg-[var(--color-surface)]">
              <div className="border-b border-[rgba(239,95,107,0.18)] px-[20px] py-[16px]">
                <div className="flex items-center gap-[8px]">
                  <AlertTriangle
                    className="h-4 w-4 text-[var(--color-danger)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <h3 className="m-0 text-[14px] font-medium text-[var(--color-danger)]">
                    Hapus Database
                  </h3>
                </div>
                <p className="mt-[6px] mb-0 text-[12px] leading-[1.5] text-ink-muted">
                  Menghapus permanen container{" "}
                  {database.engine === "mysql" ? "MySQL" : "PostgreSQL"}, sidecar phpMyAdmin bila
                  ada, penyimpanan Volume, dan seluruh data relasional. Tindakan ini tidak bisa
                  dibatalkan.
                </p>
              </div>

              <form onSubmit={remove} className="p-[20px]">
                <div className="max-w-md">
                  <label htmlFor="delete-db-confirm-input" className={fieldLabelClass}>
                    Ketik <strong className="font-medium text-ink">{projectName}</strong> untuk
                    konfirmasi
                  </label>
                  <input
                    id="delete-db-confirm-input"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    placeholder={projectName}
                    autoComplete="off"
                    required
                    className={`${inputClass} focus:border-[var(--color-danger)]`}
                  />
                </div>

                <div className="mt-[20px] flex items-center justify-end border-t border-[rgba(239,95,107,0.18)] pt-[16px]">
                  <button
                    type="submit"
                    className={dangerButtonClass}
                    disabled={busy || confirmation !== projectName}
                  >
                    {busy ? "Menghapus…" : "Hapus Database"}
                  </button>
                </div>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  );
}
