"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  Database,
  HardDrive,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  Clock,
  Search,
  X,
  Loader2,
  Layers,
  Cloud,
  Server,
} from "lucide-react";
import { useActiveMember, useActiveOrganization } from "@/lib/auth-client";
import { getError, useResource } from "@/lib/resource";
import { getBackups, type BackupSummary } from "@/lib/backups-client";
import { getRestores, requestRestore } from "@/lib/restores-client";
import { formatDateTime } from "@/lib/format";
import { useToast } from "@/components/toast-context";
import { ModalDialog } from "@/components/supabase-modal";

import {
  compactSecondaryButtonClass,
  dangerButtonClass,
  filterSelectClass,
  modalCloseClass,
  secondaryButtonClass,
} from "@/components/ui-classes";

export const backupsTableClass = [
  "backups-table w-full text-left [&_th]:px-[14px] [&_th]:py-[10px] [&_th]:text-[12px]",
  "[&_th]:font-normal [&_th]:text-ink-muted",
  "[&_th]:border-b [&_th]:border-[var(--color-border)] [&_th]:bg-[var(--color-surface)]",
  "[&_td]:px-[14px] [&_td]:py-[11px] [&_td]:border-b [&_td]:border-[var(--color-border)]",
  "[&_td]:text-[13px] [&_td]:align-middle [&_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
  "[&_tr:last-child>td]:border-b-0",
].join(" ");

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function isActive(status: string): boolean {
  return status === "pending" || status === "running";
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending: "Menunggu",
    running: "Berjalan",
    completed: "Selesai",
    failed: "Gagal",
  };

  return labels[status] ?? status;
}

function targetTypeLabel(targetType: BackupSummary["targetType"]): string {
  if (targetType === "database") return "Database";
  if (targetType === "volume") return "Volume";

  return "Platform";
}

/** running/ready = accent, in-progress = warning, failed = danger, others muted. */
function statusTone(status: string): string {
  if (status === "completed") return "text-accent";
  if (status === "failed") return "text-[var(--color-danger)]";
  if (status === "pending" || status === "running") return "text-[var(--color-warning)]";

  return "text-ink-muted";
}

type RestoreTarget = Pick<BackupSummary, "id" | "targetType" | "targetName" | "projectName">;

export default function BackupsPage() {
  const { toast } = useToast();
  const { data: organization } = useActiveOrganization();
  const { data: activeMember } = useActiveMember();

  const [target, setTarget] = useState<RestoreTarget | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const organizationId = organization?.id;
  // Better Auth stores multiple roles as a comma-separated string, so check the
  // parsed set rather than the raw value.
  const canRestore =
    activeMember?.role
      .split(",")
      .some((role) => role.trim() === "owner" || role.trim() === "admin") ?? false;

  const board = useResource(
    useCallback(async () => {
      const [nextList, nextRestores] = await Promise.all([getBackups(), getRestores()]);
      return { backups: nextList, restores: nextRestores };
    }, []),
    [organizationId],
    { enabled: Boolean(organizationId) },
  );

  const list = board.data?.backups ?? null;
  const restores = board.data?.restores ?? null;
  const loading = board.loading;
  const error = board.error;

  const restoring = restores?.restores.some((restore) => isActive(restore.status)) ?? false;
  const refreshBoard = board.refresh;

  useEffect(() => {
    if (!restoring) return;
    const timer = setInterval(() => void refreshBoard(), 5000);
    return () => clearInterval(timer);
  }, [restoring, refreshBoard]);

  const backupsList = useMemo(() => list?.backups ?? [], [list?.backups]);

  const filteredBackups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return backupsList.filter((b) => {
      if (typeFilter !== "all" && b.targetType !== typeFilter) return false;
      if (!q) return true;
      return (
        b.targetName.toLowerCase().includes(q) ||
        (b.projectName && b.projectName.toLowerCase().includes(q))
      );
    });
  }, [backupsList, search, typeFilter]);

  function activeRestoreFor(backup: BackupSummary) {
    return restores?.restores.find(
      (restore) =>
        isActive(restore.status) &&
        restore.targetType === backup.targetType &&
        restore.targetName === backup.targetName &&
        restore.projectName === backup.projectName,
    );
  }

  function beginRestore(backup: BackupSummary) {
    setTarget(backup);
    setConfirmation("");
    setSubmitError("");
  }

  function cancelRestore() {
    setTarget(null);
    setConfirmation("");
    setSubmitError("");
  }

  async function submitRestore(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) return;

    setSubmitting(true);
    setSubmitError("");
    try {
      await requestRestore(target.id, confirmation);
      toast.success(
        "Pemulihan dijadwalkan",
        `Pemulihan ${target.targetName} dijadwalkan. Service akan menyala lagi otomatis setelah selesai.`,
      );
      setTarget(null);
      setConfirmation("");
      await board.refresh();
    } catch (cause) {
      setSubmitError(getError(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="pt-[28px] pb-[64px] px-[36px] max-w-[1200px] mx-auto w-full">
      {/* Header */}
      <header className="flex items-center justify-between flex-wrap gap-[16px] mb-[20px]">
        <div className="flex items-center gap-[12px]">
          <div
            className="w-[40px] h-[40px] rounded-control bg-[var(--color-surface-raised)] border border-[var(--color-border)] flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Archive className="w-5 h-5 text-ink-muted" strokeWidth={1.5} />
          </div>
          <div>
            <h1 className="text-[24px]! font-semibold! text-ink tracking-[-0.015em]! m-0">
              Backup dan pemulihan
            </h1>
            <p className="text-[13px] text-ink-muted mt-[4px] leading-[1.4]">
              Backup harian otomatis dan riwayat pemulihan untuk{" "}
              {organization?.name ?? "Organization ini"}.
            </p>
          </div>
        </div>

        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => void board.refresh()}
          disabled={loading}
          title="Muat ulang data Backup"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span>Muat ulang</span>
        </button>
      </header>

      {/* Global Alerts */}
      {error || submitError ? (
        <div
          className="dashboard-alert py-[10px] px-[12px] border border-[#8f3d48] rounded-card text-[13px] is-error my-4"
          role="alert"
        >
          {error || submitError}
        </div>
      ) : null}

      {/* Local Storage Warning */}
      {list?.storageProvider === "local" && (
        <div
          className="flex items-start gap-[10px] py-[12px] px-[14px] rounded-card border border-[rgba(217,164,65,0.28)] bg-[rgba(217,164,65,0.06)] mb-[20px]"
          role="status"
        >
          <AlertTriangle
            className="w-4 h-4 text-[var(--color-warning)] flex-shrink-0 mt-[1px]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="text-[12.5px] leading-[1.55] text-ink-console">
            <strong className="font-medium">Penyimpanan lokal:</strong> kredensial S3 belum
            dikonfigurasi, jadi arsip Backup hanya tersimpan di server ini. Arsip tidak akan
            bertahan bila disk VPS rusak total. Konfigurasikan Environment Variable S3 agar Backup
            tersimpan di luar server.
          </div>
        </div>
      )}

      {/* Overview Cards */}
      <section
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-[12px] mb-[24px]"
        aria-label="Ringkasan Backup"
      >
        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card py-[16px] px-[18px] flex flex-col gap-[6px]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-muted">Total Backup</span>
            <Archive className="w-4 h-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          </div>
          <span className="text-[22px] font-medium text-ink tabular-nums leading-[1.2]">
            {backupsList.length}
          </span>
          <span className="text-[11.5px] text-ink-muted">Disimpan 7 hari</span>
        </div>

        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card py-[16px] px-[18px] flex flex-col gap-[6px]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-muted">Lokasi penyimpanan</span>
            {list?.storageProvider === "s3" ? (
              <Cloud className="w-4 h-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <Server className="w-4 h-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
            )}
          </div>
          <span className="text-[14px] font-medium text-ink leading-[1.3]">
            {list?.storageProvider === "s3" ? "S3 Object Storage" : "Penyimpanan server lokal"}
          </span>
          <span className="text-[11.5px] text-ink-muted">
            {list?.storageProvider === "s3"
              ? "Redundansi di lokasi lain aktif"
              : "Direktori server"}
          </span>
        </div>

        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card py-[16px] px-[18px] flex flex-col gap-[6px]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-muted">Jadwal Backup</span>
            <Clock className="w-4 h-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          </div>
          <span className="text-[13.5px] font-medium text-ink font-mono leading-[1.3]">
            Harian pukul 02:00 UTC
          </span>
          <span className="text-[11.5px] text-ink-muted">Proses cron otomatis</span>
        </div>

        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card py-[16px] px-[18px] flex flex-col gap-[6px]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-muted">Pemulihan berjalan</span>
            <RotateCcw
              className={`w-4 h-4 ${restoring ? "text-[var(--color-warning)] animate-spin" : "text-ink-muted"}`}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </div>
          <span className="text-[22px] font-medium text-ink tabular-nums leading-[1.2]">
            {restores?.restores.filter((r) => isActive(r.status)).length ?? 0}
          </span>
          <span className="text-[11.5px] text-ink-muted">
            {restoring ? "Pemulihan sedang berjalan" : "Tidak ada pemulihan aktif"}
          </span>
        </div>
      </section>

      {/* Toolbar */}
      <div className="flex items-center justify-between flex-wrap gap-[12px] mb-[16px]">
        <div className="relative w-full max-w-[340px]">
          <Search
            className="absolute left-[12px] top-1/2 -translate-y-1/2 w-[15px] h-[15px] text-ink-muted pointer-events-none"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <input
            type="search"
            placeholder="Cari Backup berdasarkan target atau Project…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="backups-search-input bg-[var(--color-surface)] w-full h-[36px] py-0 pr-[32px] pl-[36px] rounded-control border border-[var(--color-border)] text-ink-console text-[13px]! outline-none [transition:border-color_150ms_ease] focus:border-[var(--color-accent)]"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-[10px] top-1/2 -translate-y-1/2 text-ink-muted bg-transparent border-0 cursor-pointer p-[2px] flex items-center justify-center hover:text-ink-console"
              aria-label="Hapus pencarian"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-[10px]">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className={filterSelectClass}
            aria-label="Filter berdasarkan jenis target"
          >
            <option value="all">Semua target</option>
            <option value="database">Database</option>
            <option value="volume">Volume</option>
          </select>

          <span className="inline-flex items-center h-[24px] py-0 px-[8px] rounded-control-sm border border-[var(--color-border)] bg-[var(--color-surface)] text-[11.5px] tabular-nums text-ink-muted">
            {filteredBackups.length} Backup
          </span>
        </div>
      </div>

      {/* Backups Table Card */}
      <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-4" aria-label="Memuat Backup">
            {[1, 2, 3].map((n) => (
              <div key={n} className="flex items-center gap-3">
                <div className="bg-[var(--color-surface-raised)] animate-[supabasePulse_1.5s_cubic-bezier(0.4,0,0.6,1)_infinite] w-8 h-8 rounded-control flex-shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <div className="bg-[var(--color-surface-raised)] animate-[supabasePulse_1.5s_cubic-bezier(0.4,0,0.6,1)_infinite] h-4 w-32 rounded-control-sm" />
                  <div className="bg-[var(--color-surface-raised)] animate-[supabasePulse_1.5s_cubic-bezier(0.4,0,0.6,1)_infinite] h-3 w-48 rounded-control-sm" />
                </div>
                <div className="bg-[var(--color-surface-raised)] animate-[supabasePulse_1.5s_cubic-bezier(0.4,0,0.6,1)_infinite] h-6 w-16 rounded-control" />
              </div>
            ))}
          </div>
        ) : filteredBackups.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-[48px] px-[20px] text-center">
            <Archive className="w-7 h-7 text-ink-muted mb-[8px]" strokeWidth={1.5} />
            <p className="text-[14px] text-ink font-medium m-0">Belum ada Backup</p>
            <p className="text-[12px] text-ink-muted mt-[4px] mb-0">
              {search
                ? "Tidak ada Backup yang cocok dengan pencarian."
                : "Backup harian otomatis pertama akan dibuat pukul 02:00 UTC."}
            </p>
          </div>
        ) : (
          <table className={backupsTableClass}>
            <thead>
              <tr>
                <th scope="col">Target</th>
                <th scope="col">Project</th>
                <th scope="col">Dibuat</th>
                <th scope="col">Ukuran</th>
                <th scope="col">Penyimpanan</th>
                <th scope="col">Status</th>
                {canRestore ? (
                  <th scope="col" className="text-right">
                    Aksi
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {filteredBackups.map((backup) => {
                const isDb = backup.targetType === "database";
                const isVolume = backup.targetType === "volume";
                const restorable = isDb || isVolume;
                const active = activeRestoreFor(backup);
                const isSuccess = backup.status === "completed";

                return (
                  <tr key={backup.id}>
                    <td>
                      <div className="flex items-center gap-[10px]">
                        <div
                          className="w-[30px] h-[30px] rounded-control bg-[var(--color-surface-raised)] border border-[var(--color-border)] flex items-center justify-center shrink-0"
                          aria-hidden="true"
                        >
                          {isDb ? (
                            <Database className="w-3.5 h-3.5 text-ink-muted" strokeWidth={1.5} />
                          ) : (
                            <HardDrive className="w-3.5 h-3.5 text-ink-muted" strokeWidth={1.5} />
                          )}
                        </div>
                        <div>
                          <span className="font-medium text-ink-console text-[13px]">
                            {backup.targetName}
                          </span>
                          <span className="text-[11px] text-ink-muted block">
                            {targetTypeLabel(backup.targetType)}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td>
                      <div className="flex items-center gap-[6px] text-[12.5px] text-ink-console">
                        <Layers
                          className="w-3 h-3 text-ink-muted"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span>{backup.projectName ?? "Platform"}</span>
                      </div>
                    </td>

                    <td className="text-[12px] text-ink-muted font-mono tabular-nums">
                      {formatDateTime(backup.createdAt)}
                    </td>

                    <td className="text-[12px] font-mono tabular-nums text-ink-console">
                      {backup.status === "completed" ? formatSize(backup.sizeBytes) : "-"}
                    </td>

                    <td>
                      <span className="inline-flex items-center h-[20px] py-0 px-[7px] rounded-control-sm text-[10.5px] font-mono bg-[var(--color-surface-raised)] border border-[var(--color-border)] text-ink-muted">
                        {backup.storageProvider === "s3" ? "S3" : "Lokal"}
                      </span>
                    </td>

                    <td>
                      <span
                        className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${statusTone(
                          backup.status,
                        )}`}
                      >
                        <span
                          className="w-[6px] h-[6px] rounded-[50%] bg-current"
                          aria-hidden="true"
                        />
                        <span>{statusLabel(backup.status)}</span>
                      </span>
                      {backup.errorMessage ? (
                        <p className="text-[11px] text-[var(--color-danger)] mt-[4px] mb-0 max-w-xs">
                          {backup.errorMessage}
                        </p>
                      ) : null}
                    </td>

                    {canRestore ? (
                      <td className="text-right">
                        {restorable && isSuccess ? (
                          <button
                            type="button"
                            className={compactSecondaryButtonClass}
                            onClick={() => beginRestore(backup)}
                            disabled={Boolean(active) || Boolean(target)}
                          >
                            <RotateCcw
                              className={`w-3 h-3 mr-1 ${active ? "animate-spin" : ""}`}
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                            <span>{active ? "Memulihkan…" : "Pulihkan"}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-ink-muted">-</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Recent Restores History */}
      {restores && restores.restores.length > 0 && (
        <section className="mt-[32px] space-y-[12px]" aria-labelledby="recent-restores-heading">
          <div className="flex items-center gap-[8px]">
            <RotateCcw className="w-4 h-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
            <h2 id="recent-restores-heading" className="text-[13px] font-medium text-ink-console">
              Pemulihan terbaru
            </h2>
            <span className="text-[11px] tabular-nums text-ink-muted">
              {restores.restores.length}
            </span>
          </div>

          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card overflow-hidden">
            <table className={backupsTableClass}>
              <thead>
                <tr>
                  <th scope="col">Target</th>
                  <th scope="col">Project</th>
                  <th scope="col">Waktu diminta</th>
                  <th scope="col">Waktu selesai</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {restores.restores.map((restore) => {
                  return (
                    <tr key={restore.id}>
                      <td>
                        <span className="font-medium text-ink-console text-[13px]">
                          {restore.targetName}
                        </span>
                      </td>
                      <td className="text-[12.5px] text-ink-console">
                        {restore.projectName ?? "Platform"}
                      </td>
                      <td className="text-[12px] font-mono tabular-nums text-ink-muted">
                        {formatDateTime(restore.createdAt)}
                      </td>
                      <td className="text-[12px] font-mono tabular-nums text-ink-muted">
                        {restore.finishedAt ? formatDateTime(restore.finishedAt) : "-"}
                      </td>
                      <td>
                        <span
                          className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${statusTone(
                            restore.status,
                          )}`}
                        >
                          <span
                            className="w-[6px] h-[6px] rounded-[50%] bg-current"
                            aria-hidden="true"
                          />
                          <span>{statusLabel(restore.status)}</span>
                        </span>
                        {restore.errorMessage ? (
                          <p className="text-[11px] text-[var(--color-danger)] mt-[4px] mb-0 max-w-xs">
                            {restore.errorMessage}
                          </p>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Modal: Restore Confirmation */}
      {target && (
        <ModalDialog labelledBy="restore-modal-title" onClose={cancelRestore}>
          <div className="supabase-modal-header flex items-center justify-between py-[16px] px-[20px]">
            <div className="flex items-center gap-[8px]">
              <RotateCcw
                className="w-4 h-4 text-[var(--color-danger)]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <h2 id="restore-modal-title">Pulihkan {target.targetName}</h2>
            </div>
            <button
              type="button"
              className={modalCloseClass}
              onClick={cancelRestore}
              aria-label="Tutup dialog"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <form onSubmit={submitRestore}>
            <div className="supabase-modal-body space-y-[14px]">
              <div className="p-[12px] rounded-card bg-[var(--color-surface-raised)] border border-[rgba(239,95,107,0.28)] text-ink-console text-[12.5px] leading-[1.55]">
                <strong className="font-medium text-[var(--color-danger)]">Peringatan:</strong>{" "}
                pemulihan akan menimpa data aktif <strong>{target.targetName}</strong> dengan Backup
                ini. Service yang terhubung di{" "}
                <strong>{target.projectName ?? "Project ini"}</strong> akan dihentikan sementara dan
                menyala lagi otomatis setelah selesai. Tindakan ini tidak bisa dibatalkan.
              </div>

              <div>
                <label
                  htmlFor="confirm-restore-input"
                  className="block text-[12.5px] font-medium text-ink-muted mb-[6px]"
                >
                  Ketik <strong className="font-mono text-ink-console">{target.targetName}</strong>{" "}
                  untuk konfirmasi:
                </label>
                <input
                  id="confirm-restore-input"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  placeholder={target.targetName}
                  autoComplete="off"
                  spellCheck="false"
                  required
                  className="supabase-modal-input w-full h-[36px] py-0 px-[12px] rounded-control bg-[var(--color-console)] text-ink-console outline-none [transition:border-color_150ms] border border-[var(--color-border)] focus:border-[var(--color-accent)]"
                  autoFocus
                />
              </div>
            </div>

            <div className="supabase-modal-footer">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={cancelRestore}
                disabled={submitting}
              >
                Batal
              </button>
              <button
                type="submit"
                className={dangerButtonClass}
                disabled={submitting || confirmation.trim() !== target.targetName}
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" strokeWidth={1.5} />
                    Memulihkan…
                  </>
                ) : (
                  "Pulihkan Backup"
                )}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
