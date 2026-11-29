"use client";

import { useCallback, useState } from "react";
import {
  createServiceVolume,
  deleteServiceVolume,
  getServiceVolume,
  type VolumeSummary,
} from "@/lib/services-client";
import { getError, useResource } from "@/lib/resource";
import { formatDateTime } from "@/lib/format";
import { SupabaseModal } from "@/components/supabase-modal";
import { recordsTableClass } from "@/components/records-table";

import {
  dangerLinkButtonClass,
  redeployBannerClass,
  secondaryButtonClass,
  tableWrapClass,
} from "@/components/ui-classes";

const volumeTableClass = [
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

function usageLabel(volume: VolumeSummary): string {
  if (!volume.exists) {
    return "Dibuat pada Deployment berikutnya";
  }
  if (volume.usageMb === null) {
    return "Tidak tersedia: node tidak merespons";
  }

  return `${volume.usageMb} MB dari ${volume.sizeMb} MB`;
}

/**
 * The Service's one persistent Volume. Every role can see the mount path and the
 * usage the Node Agent measures; owners and admins can add or delete it. A Volume
 * change is not live until the next Deployment, so the panel repeats the
 * redeploy banner.
 */
export function VolumePanel({
  serviceId,
  needsRedeploy,
  canManage,
}: {
  serviceId: string;
  needsRedeploy: boolean;
  canManage: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [mountPath, setMountPath] = useState("/data");
  const [sizeMb, setSizeMb] = useState(1024);
  // Create and delete failures share one slot next to the load error.
  const [actionError, setActionError] = useState("");

  const panel = useResource(
    useCallback(async () => {
      const result = await getServiceVolume(serviceId);
      return { volume: result.volume, needsRedeploy: result.needsRedeploy };
    }, [serviceId]),
    [serviceId],
  );
  const volume: VolumeSummary | null = panel.data?.volume ?? null;
  const redeployNeeded = panel.data?.needsRedeploy ?? needsRedeploy;
  const loading = panel.loading;

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      await createServiceVolume(serviceId, { mountPath, sizeMb });
      setCreating(false);
      await panel.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Hapus Volume ini beserta seluruh data yang tersimpan di dalamnya?")) {
      return;
    }

    setBusy(true);
    setActionError("");
    try {
      await deleteServiceVolume(serviceId);
      await panel.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
      aria-labelledby="volume-heading"
    >
      <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
        <h2 id="volume-heading">Volume</h2>
        {canManage && !volume ? (
          <button
            className="supabase-btn-green"
            type="button"
            onClick={() => setCreating(true)}
            disabled={creating}
          >
            Tambah Volume
          </button>
        ) : null}
      </div>

      {redeployNeeded ? (
        <p className={redeployBannerClass} role="status">
          Perubahan Volume sudah tersimpan tetapi belum aktif. Deploy ulang Service ini untuk
          menerapkannya.
        </p>
      ) : null}

      {panel.error || actionError ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {panel.error || actionError}
        </p>
      ) : null}

      {creating ? (
        <SupabaseModal title="Tambah Volume" onClose={() => setCreating(false)}>
          <form onSubmit={create}>
            <div className="supabase-modal-body">
              <p className="mb-4 text-[13px] text-ink-muted">
                Volume menyimpan file antar restart dan deploy ulang. Ukurannya tetap sampai
                Deployment berikutnya.
              </p>
              <div className="mb-4">
                <label htmlFor="volume-path-input" className={fieldLabelClass}>
                  Path mount
                </label>
                <input
                  id="volume-path-input"
                  className={fieldInputClass}
                  value={mountPath}
                  onChange={(event) => setMountPath(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="/data"
                  required
                />
              </div>
              <div>
                <label htmlFor="volume-size-input" className={fieldLabelClass}>
                  Ukuran (MB)
                </label>
                <input
                  id="volume-size-input"
                  className={fieldInputClass}
                  value={sizeMb}
                  onChange={(event) => setSizeMb(Number(event.target.value))}
                  type="number"
                  min={1}
                  max={1024}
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
                {busy ? "Menyimpan…" : "Tambah"}
              </button>
            </div>
          </form>
        </SupabaseModal>
      ) : null}

      {loading ? (
        <p
          className="dashboard-table-empty p-[20px] text-center text-[13px] text-ink-muted"
          role="status"
        >
          Memuat Volume…
        </p>
      ) : !volume ? (
        <div className="dashboard-empty-state rounded-card border border-dashed border-[var(--color-border)] px-[20px] py-[32px] text-center">
          <h3>Belum ada Volume</h3>
          <p>
            Volume menyimpan file antar restart dan deploy ulang. Setiap Service dapat punya satu,
            maksimal 1 GB.
          </p>
        </div>
      ) : (
        <div className={tableWrapClass}>
          <table className={volumeTableClass}>
            <thead>
              <tr>
                <th scope="col">Path mount</th>
                <th scope="col">Ukuran</th>
                <th scope="col">Pemakaian</th>
                <th scope="col">Dibuat</th>
                {canManage ? <th scope="col">Aksi</th> : null}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-label="Path mount">
                  <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                    {volume.mountPath}
                  </code>
                </td>
                <td data-label="Ukuran">{volume.sizeMb} MB</td>
                <td data-label="Pemakaian" className="svc-cell-wide">
                  <div className="flex min-w-[140px] flex-col gap-[6px]">
                    <span>{usageLabel(volume)}</span>
                    {volume.exists && volume.usageMb !== null ? (
                      <span
                        className="block h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-surface-raised)]"
                        aria-hidden="true"
                      >
                        <span
                          className="block h-full rounded-full bg-[var(--color-accent)]"
                          style={{
                            width: `${Math.min(100, Math.round((volume.usageMb / volume.sizeMb) * 100))}%`,
                          }}
                        />
                      </span>
                    ) : null}
                  </div>
                </td>
                <td data-label="Dibuat" className="svc-cell-wide">
                  {formatDateTime(volume.createdAt)}
                </td>
                {canManage ? (
                  <td data-label="Aksi" className="svc-cell-actions">
                    <div className="deployment-actions flex flex-wrap items-center gap-[8px]">
                      <button
                        className={dangerLinkButtonClass}
                        type="button"
                        onClick={() => void remove()}
                        disabled={busy}
                      >
                        Hapus
                      </button>
                    </div>
                  </td>
                ) : null}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
