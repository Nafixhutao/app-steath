"use client";

import { useCallback, useState } from "react";
import {
  createEnvironmentVariable,
  deleteEnvironmentVariable,
  listEnvironmentVariables,
  revealEnvironmentVariable,
  updateEnvironmentVariable,
  type EnvironmentVariableSummary,
} from "@/lib/services-client";
import { getError, useResource } from "@/lib/resource";
import { formatDateTime } from "@/lib/format";
import { SupabaseModal } from "@/components/supabase-modal";
import { recordsTableClass } from "@/components/records-table";

import {
  dangerLinkButtonClass,
  dashboardLinkButtonClass,
  redeployBannerClass,
  secondaryButtonClass,
  tableWrapClass,
} from "@/components/ui-classes";

type DraftState = {
  mode: "create" | "edit";
  variableId?: string;
  key: string;
  value: string;
  /** True once a value has been typed in edit mode, so an empty field keeps the old value. */
  valueTouched: boolean;
};

const EMPTY_DRAFT: DraftState = { mode: "create", key: "", value: "", valueTouched: false };

const environmentTableClass = [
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

/**
 * Environment Variables for one Service. The values are always masked in the
 * table: the full value appears only after an explicit Reveal, and every
 * change here tells the user the Service needs a redeploy to pick it up.
 */
export function EnvironmentPanel({
  serviceId,
  needsRedeploy,
}: {
  serviceId: string;
  needsRedeploy: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [revealed, setRevealed] = useState<{ id: string; value: string } | null>(null);
  // Save, remove, and reveal failures share one slot next to the load error.
  const [actionError, setActionError] = useState("");

  const environment = useResource(
    useCallback(async () => {
      const result = await listEnvironmentVariables(serviceId);
      return { variables: result.variables, needsRedeploy: result.needsRedeploy };
    }, [serviceId]),
    [serviceId],
  );
  const variables: EnvironmentVariableSummary[] = environment.data?.variables ?? [];
  const redeployNeeded = environment.data?.needsRedeploy ?? needsRedeploy;
  const loading = environment.loading;

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setActionError("");
    try {
      if (draft.mode === "create") {
        await createEnvironmentVariable(serviceId, { key: draft.key, value: draft.value });
      } else if (draft.variableId) {
        await updateEnvironmentVariable(serviceId, draft.variableId, {
          key: draft.key,
          ...(draft.valueTouched ? { value: draft.value } : {}),
        });
      }
      setDraft(null);
      await environment.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove(variable: EnvironmentVariableSummary) {
    setBusy(true);
    setActionError("");
    try {
      await deleteEnvironmentVariable(serviceId, variable.id);
      setRevealed((current) => (current?.id === variable.id ? null : current));
      await environment.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function reveal(variable: EnvironmentVariableSummary) {
    setActionError("");
    // Revealing again collapses the value, so a secret is never left on screen.
    if (revealed?.id === variable.id) {
      setRevealed(null);
      return;
    }

    try {
      const result = await revealEnvironmentVariable(serviceId, variable.id);
      setRevealed({ id: result.id, value: result.value });
    } catch (cause) {
      setActionError(getError(cause));
    }
  }

  return (
    <section
      className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
      aria-labelledby="environment-heading"
    >
      <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
        <h2 id="environment-heading">Environment Variable</h2>
        <button
          className="supabase-btn-green"
          type="button"
          onClick={() => setDraft(EMPTY_DRAFT)}
          disabled={draft?.mode === "create"}
        >
          Tambah
        </button>
      </div>

      {redeployNeeded ? (
        <p className={redeployBannerClass} role="status">
          Perubahan Environment sudah tersimpan tetapi belum aktif. Deploy ulang Service ini untuk
          menerapkannya.
        </p>
      ) : null}

      {environment.error || actionError ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {environment.error || actionError}
        </p>
      ) : null}

      {draft ? (
        <SupabaseModal
          title={
            draft.mode === "create" ? "Tambah Environment Variable" : "Ubah Environment Variable"
          }
          onClose={() => setDraft(null)}
        >
          <form onSubmit={save}>
            <div className="supabase-modal-body">
              <p className="mb-4 text-[13px] text-ink-muted">
                Nilai dienkripsi saat disimpan dan tetap tersamar di tabel. Deploy ulang Service
                untuk menerapkan perubahan.
              </p>
              <p className="mb-4 text-[13px] text-ink-muted">
                Untuk memakai Service lain di Project ini, tulis{" "}
                <code>{"${{service-slug.KEY}}"}</code>; <code>URL</code> mengarah ke alamat Service
                tersebut.
              </p>
              <div className="mb-4">
                <label htmlFor="env-key-input" className={fieldLabelClass}>
                  Key
                </label>
                <input
                  id="env-key-input"
                  className={fieldInputClass}
                  value={draft.key}
                  onChange={(event) => setDraft({ ...draft, key: event.target.value })}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="API_TOKEN"
                  required
                />
              </div>
              <div>
                <label htmlFor="env-value-input" className={fieldLabelClass}>
                  {draft.mode === "edit"
                    ? "Nilai baru (biarkan kosong untuk mempertahankan)"
                    : "Nilai"}
                </label>
                <input
                  id="env-value-input"
                  className={fieldInputClass}
                  value={draft.value}
                  onChange={(event) =>
                    setDraft({ ...draft, value: event.target.value, valueTouched: true })
                  }
                  autoComplete="off"
                  spellCheck={false}
                  type="password"
                />
              </div>
            </div>
            <div className="supabase-modal-footer">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setDraft(null)}
                disabled={busy}
              >
                Batal
              </button>
              <button type="submit" className="supabase-btn-green" disabled={busy}>
                {busy ? "Menyimpan…" : draft.mode === "create" ? "Tambah" : "Simpan"}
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
          Memuat Environment Variable…
        </p>
      ) : variables.length === 0 ? (
        <div className="dashboard-empty-state rounded-card border border-dashed border-[var(--color-border)] px-[20px] py-[32px] text-center">
          <h3>Belum ada Environment Variable</h3>
          <p>Tambahkan satu untuk meneruskan secret, seperti token API, ke container Service.</p>
        </div>
      ) : (
        <div className={tableWrapClass}>
          <table className={environmentTableClass}>
            <thead>
              <tr>
                <th scope="col">Key</th>
                <th scope="col">Nilai</th>
                <th scope="col">Diperbarui</th>
                <th scope="col">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {variables.map((variable) => {
                const isRevealed = revealed?.id === variable.id;

                return (
                  <tr key={variable.id}>
                    <td data-label="Key">
                      <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                        {variable.key}
                      </code>
                    </td>
                    <td data-label="Nilai">
                      <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)] [overflow-wrap:anywhere]">
                        {isRevealed ? (revealed?.value ?? "") : variable.maskedValue}
                      </code>
                    </td>
                    <td data-label="Diperbarui" className="svc-cell-wide">
                      {formatDateTime(variable.updatedAt)}
                    </td>
                    <td data-label="Aksi" className="svc-cell-actions">
                      <div className="deployment-actions flex flex-wrap items-center gap-[8px]">
                        <button
                          className={dashboardLinkButtonClass}
                          type="button"
                          onClick={() => void reveal(variable)}
                        >
                          {isRevealed ? "Sembunyikan" : "Tampilkan"}
                        </button>
                        <button
                          className={dashboardLinkButtonClass}
                          type="button"
                          onClick={() =>
                            setDraft({
                              mode: "edit",
                              variableId: variable.id,
                              key: variable.key,
                              value: "",
                              valueTouched: false,
                            })
                          }
                          disabled={busy}
                        >
                          Ubah
                        </button>
                        <button
                          className={dangerLinkButtonClass}
                          type="button"
                          onClick={() => void remove(variable)}
                          disabled={busy}
                        >
                          Hapus
                        </button>
                      </div>
                    </td>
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
