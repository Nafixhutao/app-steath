"use client";

import { useState } from "react";
import {
  addServiceCustomDomain,
  deleteServiceCustomDomain,
  getServiceCustomDomain,
  verifyServiceCustomDomain,
  type CustomDomainSummary,
} from "@/lib/services-client";
import { getError, useResource } from "@/lib/resource";
import { formatDateTime } from "@/lib/format";
import { SupabaseModal } from "@/components/supabase-modal";
import { recordsTableClass } from "@/components/records-table";

import {
  dangerLinkButtonClass,
  secondaryButtonClass,
  serviceMetaClass,
} from "@/components/ui-classes";

const domainTableClass = [
  recordsTableClass,
  "[&_thead_th]:border-[var(--color-border)] [&_thead_th]:bg-[var(--color-console)]",
  "[&_thead_th]:text-[12px] [&_thead_th]:font-normal [&_thead_th]:text-ink-muted",
  "[&_tbody_td]:border-[var(--color-border)] [&_tbody_td]:text-ink-console",
  "[&_tbody_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
  "[&_td_code]:bg-[var(--color-surface-raised)] [&_td_code]:text-ink-console",
  "[&_code]:[overflow-wrap:anywhere]",
].join(" ");

const fieldLabelClass = "mb-[6px] block text-[12.5px] font-medium text-ink-muted";
const fieldInputClass = [
  "h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)]",
  "px-[12px] py-0 text-[13px] text-ink-console outline-none",
  "[transition:border-color_150ms] focus:border-[var(--color-accent)]",
].join(" ");

function statusLabel(status: CustomDomainSummary["status"]): string {
  switch (status) {
    case "active":
      return "Aktif";
    case "failed":
      return "Verifikasi gagal";
    default:
      return "Menunggu verifikasi";
  }
}

/**
 * The Service's optional Custom Domain. Owners and admins add the hostname,
 * publish the DNS records the panel shows, and verify once DNS propagates. The
 * Platform Subdomain keeps serving whether or not verification succeeds.
 */
export function CustomDomainPanel({
  serviceId,
  canManage,
}: {
  serviceId: string;
  canManage: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [hostname, setHostname] = useState("");
  // Add, verify, and delete failures share one slot next to the load error.
  const [actionError, setActionError] = useState("");

  const domain = useResource(() => getServiceCustomDomain(serviceId), [serviceId]);
  const domainData: CustomDomainSummary | null = domain.data;
  const domainTone =
    domainData?.status === "active"
      ? "bg-accent"
      : domainData?.status === "failed"
        ? "bg-[var(--color-danger)]"
        : "bg-[var(--color-warning)]";

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      await addServiceCustomDomain(serviceId, hostname.trim());
      setHostname("");
      setAdding(false);
      await domain.refresh();
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setActionError("");
    try {
      // Verify returns the updated domain; adopt it without a round trip.
      domain.setData(await verifyServiceCustomDomain(serviceId));
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Hapus Domain khusus ini? Route dan status sertifikatnya ikut dihapus.")) {
      return;
    }

    setBusy(true);
    setActionError("");
    try {
      await deleteServiceCustomDomain(serviceId);
      domain.setData(null);
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
      aria-labelledby="custom-domain-heading"
    >
      <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
        <h2 id="custom-domain-heading">Domain khusus</h2>
        {canManage && !domainData ? (
          <button
            className="supabase-btn-green"
            type="button"
            onClick={() => setAdding(true)}
            disabled={adding}
          >
            Tambah Domain
          </button>
        ) : null}
      </div>

      {domain.error || actionError ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {domain.error || actionError}
        </p>
      ) : null}

      {adding ? (
        <SupabaseModal title="Tambah Domain khusus" onClose={() => setAdding(false)}>
          <form onSubmit={add}>
            <div className="supabase-modal-body">
              <p className="mb-4 text-[13px] text-ink-muted">
                Arahkan hostname ke IP platform, lalu verifikasi kepemilikan dengan record TXT yang
                muncul setelah ditambahkan.
              </p>
              <label htmlFor="domain-hostname-input" className={fieldLabelClass}>
                Hostname
              </label>
              <input
                id="domain-hostname-input"
                className={fieldInputClass}
                value={hostname}
                onChange={(event) => setHostname(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="app.example.com"
                required
              />
            </div>
            <div className="supabase-modal-footer">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setAdding(false)}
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

      {domain.loading ? (
        <p
          className="dashboard-table-empty p-[20px] text-center text-[13px] text-ink-muted"
          role="status"
        >
          Memuat Domain khusus…
        </p>
      ) : !domainData ? (
        <div className="dashboard-empty-state rounded-card border border-dashed border-[var(--color-border)] px-[20px] py-[32px] text-center">
          <h3>Belum ada Domain khusus</h3>
          <p>
            Service dapat melayani satu domain milik Anda selain Subdomain platform. Kepemilikan
            dibuktikan dengan record TXT sebelum HTTPS aktif.
          </p>
        </div>
      ) : (
        <div className="custom-domain-details">
          <dl className={serviceMetaClass}>
            <div>
              <dt>Hostname</dt>
              <dd>{domainData.hostname}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd className="inline-flex items-center gap-[6px]">
                <span className={`h-[6px] w-[6px] rounded-full ${domainTone}`} aria-hidden="true" />
                {statusLabel(domainData.status)}
              </dd>
            </div>
            <div>
              <dt>Sertifikat</dt>
              <dd>
                {domainData.certificateStatus === "issued"
                  ? "Terbit"
                  : domainData.certificateStatus === "failed"
                    ? "Belum terbit"
                    : "Menunggu verifikasi"}
              </dd>
            </div>
            {domainData.verifiedAt ? (
              <div>
                <dt>Diverifikasi</dt>
                <dd>{formatDateTime(domainData.verifiedAt)}</dd>
              </div>
            ) : null}
          </dl>

          {domainData.lastError ? (
            <p
              className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
              role="alert"
            >
              {domainData.lastError}
            </p>
          ) : null}

          <div className="custom-domain-records mt-[20px]">
            <h3 className="m-0 mb-[4px] text-[13px] font-medium text-ink-console">Record DNS</h3>
            <p className="m-0 mb-[12px] text-[12.5px] text-ink-muted">
              Tambahkan record ini di penyedia DNS Anda, lalu verifikasi. Perubahan DNS dapat
              memakan waktu.
            </p>
            <table className={domainTableClass}>
              <thead>
                <tr>
                  <th scope="col">Tipe</th>
                  <th scope="col">Nama</th>
                  <th scope="col">Nilai</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td data-label="Tipe">TXT</td>
                  <td data-label="Nama">
                    <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                      {domainData.instructions.txt.name}
                    </code>
                  </td>
                  <td data-label="Nilai" className="svc-cell-wide">
                    <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                      {domainData.instructions.txt.value}
                    </code>
                  </td>
                </tr>
                <tr>
                  <td data-label="Tipe">A</td>
                  <td data-label="Nama">
                    <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                      {domainData.instructions.a.name}
                    </code>
                  </td>
                  <td data-label="Nilai" className="svc-cell-wide">
                    {domainData.instructions.a.value ? (
                      <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                        {domainData.instructions.a.value}
                      </code>
                    ) : (
                      <span>Belum dikonfigurasi. Gunakan CNAME sebagai gantinya.</span>
                    )}
                  </td>
                </tr>
                <tr>
                  <td data-label="Tipe">CNAME</td>
                  <td data-label="Nama">
                    <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                      {domainData.instructions.cname.name}
                    </code>
                  </td>
                  <td data-label="Nilai" className="svc-cell-wide">
                    <code className="text-[12px] tabular-nums [font-family:var(--font-console-mono)]">
                      {domainData.instructions.cname.value}
                    </code>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {canManage ? (
            <div className="deployment-actions mt-[16px] flex flex-wrap items-center gap-[8px]">
              <button
                className={secondaryButtonClass}
                type="button"
                onClick={() => void verify()}
                disabled={busy}
              >
                {busy ? "Memeriksa…" : "Verifikasi DNS"}
              </button>
              <button
                className={dangerLinkButtonClass}
                type="button"
                onClick={() => void remove()}
                disabled={busy}
              >
                Hapus
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
