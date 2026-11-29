"use client";

import { Download } from "lucide-react";
import { getServiceManifest } from "@/lib/services-client";
import { useResource } from "@/lib/resource";

/**
 * The Service's configuration as a downloadable manifest. It is read-only on
 * purpose: the Service row stays the only source of truth, and the badge says
 * whether the live container predates the current configuration.
 */
export function ConfigManifestPanel({ serviceId }: { serviceId: string }) {
  const manifest = useResource(() => getServiceManifest(serviceId), [serviceId]);

  function download() {
    if (!manifest.data) return;

    const blob = new Blob([`${JSON.stringify(manifest.data, null, 2)}\n`], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "stealth.config.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  const drift = manifest.data?.drift ?? false;

  return (
    <section
      className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
      aria-labelledby="manifest-heading"
    >
      <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
        <h2 id="manifest-heading">Manifest konfigurasi</h2>
        {manifest.data ? (
          <span
            className={`inline-flex items-center gap-[6px] text-[12px] ${drift ? "text-[var(--color-warning)]" : "text-accent"}`}
          >
            <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
            {drift ? "Perlu deploy ulang" : "Sudah sinkron"}
          </span>
        ) : null}
      </div>

      {manifest.error ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {manifest.error}
        </p>
      ) : null}

      <p className="my-[14px] text-[13px] text-ink-muted">
        Cuplikan hanya-baca dari konfigurasi build dan runtime Service ini. Nama Environment
        Variable disertakan; nilainya tidak. Simpan <code>stealth.config.json</code> yang diunduh di
        samping repository sebagai referensi.
      </p>
      <p className="mb-[14px] text-[13px] text-ink-muted">
        {manifest.data
          ? `Revisi konfigurasi ${manifest.data.revision}${
              manifest.data.liveRevision === null
                ? " (belum di-deploy)"
                : `, container aktif di revisi ${manifest.data.liveRevision}`
            }.`
          : ""}
      </p>

      <button
        className="dashboard-link-button inline-flex items-center gap-[6px] text-[12px]"
        type="button"
        onClick={download}
        disabled={!manifest.data}
      >
        <Download size={14} strokeWidth={1.8} aria-hidden="true" />
        Unduh manifest
      </button>
    </section>
  );
}
