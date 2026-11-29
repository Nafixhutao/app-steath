"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { ExternalLink, Plus } from "lucide-react";
import {
  createPreview,
  deleteService,
  listPreviews,
  serviceStatusLabel,
  type PreviewEnvironment,
} from "@/lib/services-client";
import { getError, useResource } from "@/lib/resource";
import { formatDateTime } from "@/lib/format";
import { SupabaseModal } from "@/components/supabase-modal";
import { recordsTableClass } from "@/components/records-table";

import {
  dangerLinkButtonClass,
  secondaryButtonClass,
  tableWrapClass,
} from "@/components/ui-classes";

const previewTableClass = [
  recordsTableClass,
  "[&_thead_th]:border-[var(--color-border)] [&_thead_th]:bg-[var(--color-console)]",
  "[&_thead_th]:text-[12px] [&_thead_th]:font-normal [&_thead_th]:text-ink-muted",
  "[&_tbody_td]:border-[var(--color-border)] [&_tbody_td]:text-ink-console",
  "[&_tbody_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
  "[&_td_code]:bg-[var(--color-surface-raised)] [&_td_code]:text-ink-console",
].join(" ");

const fieldLabelClass = "mb-[6px] block text-[12.5px] font-medium text-ink-muted";
const fieldInputClass = [
  "h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)]",
  "px-[12px] py-0 text-[13px] text-ink-console outline-none",
  "[transition:border-color_150ms] focus:border-[var(--color-accent)]",
].join(" ");

const DEFAULT_TTL_HOURS = 24;
const MAX_TTL_HOURS = 24 * 7;

function statusTone(status: PreviewEnvironment["status"]): string {
  if (status === "running") return "text-accent";
  if (status === "failed") return "text-[var(--color-danger)]";
  if (status === "deploying" || status === "suspended") return "text-[var(--color-warning)]";
  return "text-ink-muted";
}

/**
 * Preview environments of one Service. Each Preview is a real Service row with
 * its own Platform Subdomain, so it is opened through the normal Service page;
 * this panel only creates and removes them. Deletion is the same guarded
 * Service delete, which also removes the Preview's container and route.
 */
export function PreviewsPanel({
  serviceId,
  parentBranch,
  isPreview,
  canManage,
}: {
  serviceId: string;
  parentBranch: string;
  isPreview: boolean;
  canManage: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [branch, setBranch] = useState("");
  const [ttlHours, setTtlHours] = useState(DEFAULT_TTL_HOURS);
  const [actionError, setActionError] = useState("");

  const previews = useResource(
    useCallback(() => listPreviews(serviceId), [serviceId]),
    [serviceId],
    // A Preview cannot have its own Previews, so its page skips the request.
    { enabled: !isPreview },
  );

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      await createPreview(serviceId, {
        branch: branch.trim() || parentBranch,
        ttlHours,
      });
      setCreating(false);
      setBranch("");
      setTtlHours(DEFAULT_TTL_HOURS);
      await previews.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove(preview: PreviewEnvironment) {
    if (!window.confirm(`Hapus Preview "${preview.name}"?`)) {
      return;
    }

    setBusy(true);
    setActionError("");
    try {
      await deleteService(preview.id, preview.name);
      await previews.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  if (isPreview) return null;

  return (
    <section
      className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
      aria-labelledby="previews-heading"
    >
      <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
        <h2 id="previews-heading">Preview</h2>
        {canManage ? (
          <button
            className="supabase-btn-green"
            type="button"
            onClick={() => setCreating(true)}
            disabled={creating}
          >
            <Plus size={14} strokeWidth={2} aria-hidden="true" />
            Preview baru
          </button>
        ) : null}
      </div>

      <p className="my-[14px] text-[13px] text-ink-muted">
        Preview menjalankan Service ini dari branch lain di Subdomain platform-nya sendiri. Preview
        dihentikan otomatis saat masa berlakunya habis; barisnya tetap ada agar riwayat terlihat.
      </p>

      {previews.error || actionError ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {previews.error || actionError}
        </p>
      ) : null}

      {creating ? (
        <SupabaseModal title="Preview baru" onClose={() => setCreating(false)}>
          <form onSubmit={create}>
            <div className="supabase-modal-body">
              <p className="mb-4 text-[13px] text-ink-muted">
                Preview menyalin konfigurasi build dan Environment Variable Service ini. Volume
                tidak ikut disalin, jadi Preview tidak dapat menulis ke data produksi.
              </p>
              <div className="mb-4">
                <label htmlFor="preview-branch-input" className={fieldLabelClass}>
                  Branch
                </label>
                <input
                  id="preview-branch-input"
                  className={fieldInputClass}
                  value={branch}
                  onChange={(event) => setBranch(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={parentBranch}
                />
              </div>
              <div>
                <label htmlFor="preview-ttl-input" className={fieldLabelClass}>
                  Masa berlaku (jam)
                </label>
                <input
                  id="preview-ttl-input"
                  className={fieldInputClass}
                  value={ttlHours}
                  onChange={(event) => setTtlHours(Number(event.target.value))}
                  type="number"
                  min={1}
                  max={MAX_TTL_HOURS}
                  required
                />
              </div>
            </div>
            <div className="supabase-modal-footer">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setCreating(false)}
                disabled={busy}
              >
                Batal
              </button>
              <button type="submit" className="supabase-btn-green" disabled={busy}>
                {busy ? "Membuat…" : "Buat Preview"}
              </button>
            </div>
          </form>
        </SupabaseModal>
      ) : null}

      {previews.loading ? (
        <p
          className="dashboard-table-empty p-[20px] text-center text-[13px] text-ink-muted"
          role="status"
        >
          Memuat Preview…
        </p>
      ) : !previews.data || previews.data.length === 0 ? (
        <div className="dashboard-empty-state rounded-card border border-dashed border-[var(--color-border)] px-[20px] py-[32px] text-center">
          <h3>Belum ada Preview</h3>
          <p>Buat satu untuk meninjau branch lain sebelum masuk ke Service utama.</p>
        </div>
      ) : (
        <div className={tableWrapClass}>
          <table className={previewTableClass}>
            <thead>
              <tr>
                <th scope="col">Preview</th>
                <th scope="col">Branch</th>
                <th scope="col">Status</th>
                <th scope="col">Kedaluwarsa</th>
                {canManage ? <th scope="col">Aksi</th> : null}
              </tr>
            </thead>
            <tbody>
              {previews.data.map((preview) => {
                return (
                  <tr key={preview.id}>
                    <td data-label="Preview">
                      <Link
                        className="inline-flex items-center gap-[6px] text-ink-console no-underline hover:text-accent"
                        href={`/dashboard/services/${preview.id}`}
                      >
                        {preview.name}
                        <ExternalLink size={12} strokeWidth={1.8} aria-hidden="true" />
                      </Link>
                    </td>
                    <td data-label="Branch">
                      <code className="text-[12px] [font-family:var(--font-console-mono)]">
                        {preview.branch}
                      </code>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`inline-flex items-center gap-[6px] text-[12.5px] ${statusTone(preview.status)}`}
                      >
                        <span
                          className="h-[6px] w-[6px] rounded-full bg-current"
                          aria-hidden="true"
                        />
                        {serviceStatusLabel(preview.status)}
                      </span>
                    </td>
                    <td data-label="Kedaluwarsa">{formatDateTime(preview.previewExpiresAt)}</td>
                    {canManage ? (
                      <td data-label="Aksi" className="svc-cell-actions">
                        <div className="deployment-actions flex flex-wrap items-center gap-[8px]">
                          <button
                            className={dangerLinkButtonClass}
                            type="button"
                            onClick={() => void remove(preview)}
                            disabled={busy}
                          >
                            Hapus
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
