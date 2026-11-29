"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Container,
  Plus,
  ExternalLink,
  GitBranch,
  Server,
  Cpu,
  Trash2,
  X,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import {
  createService,
  deleteService,
  listServices,
  type ServiceSummary,
} from "@/lib/services-client";
import { SERVICE_STATUS, statusToneClass } from "@/lib/status";
import { QUOTAS } from "@/lib/platform/quota-limits";
import { useResource } from "@/lib/resource";
import { useAction } from "@/components/use-action";
import { ModalDialog } from "@/components/supabase-modal";

import {
  dangerButtonClass,
  modalCloseClass,
  secondaryButtonClass,
  serviceDeleteButtonClass,
} from "@/components/ui-classes";

const EMPTY_FORM = {
  name: "",
  repoUrl: "",
  branch: "main",
  dockerfilePath: "Dockerfile",
  containerPort: "3000",
  healthPath: "",
};

const fieldLabelClass = "mb-[6px] block text-[12.5px]! text-ink-muted!";
const inputClass = [
  "h-[36px] w-full py-0 px-[12px] rounded-control border border-[var(--color-border)]",
  "bg-[var(--color-surface)] text-[13px] text-ink outline-none",
  "[transition:border-color_150ms] focus:border-[var(--color-accent)]",
].join(" ");
const modalChromeClass = "max-w-lg bg-[var(--color-surface)]! border-[var(--color-border)]!";

export function ServicesPanel({
  projectId,
  canManage,
  onChanged,
}: {
  projectId: string;
  canManage: boolean;
  onChanged?: () => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ServiceSummary | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const action = useAction();
  const busy = action.busy;
  const actionError = action.error;

  const limit = QUOTAS.servicesPerProject;

  const panel = useResource(() => listServices(projectId), [projectId]);
  const services: ServiceSummary[] = panel.data ?? [];
  const loading = panel.loading;
  const atLimit = services.length >= limit;

  function update<K extends keyof typeof EMPTY_FORM>(key: K, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const createdName = form.name.trim();
    await action.run(
      () =>
        createService(projectId, {
          name: createdName,
          repoUrl: form.repoUrl.trim(),
          branch: form.branch.trim() || undefined,
          dockerfilePath: form.dockerfilePath.trim() || undefined,
          containerPort: form.containerPort.trim() ? Number(form.containerPort) : undefined,
          healthPath: form.healthPath.trim() || undefined,
        }),
      {
        key: "create",
        success: { title: "Service dibuat", description: `"${createdName}" sedang di-deploy.` },
        refresh: async () => {
          await panel.refresh();
          onChanged?.();
        },
        onSuccess: () => {
          setForm(EMPTY_FORM);
          setModalOpen(false);
        },
      },
    );
  }

  async function handleDelete(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deleteTarget) return;

    const target = deleteTarget;
    await action.run(() => deleteService(target.id, deleteConfirm), {
      key: `delete:${target.id}`,
      success: { title: "Service dihapus", description: `"${target.name}" sudah dihapus.` },
      refresh: async () => {
        await panel.refresh();
        onChanged?.();
      },
      onSuccess: () => {
        setDeleteTarget(null);
        setDeleteConfirm("");
      },
    });
  }

  return (
    <div className="space-y-[16px]">
      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-[12px]">
        <div>
          <h2 className="m-0 text-[14px] font-medium text-ink">Service</h2>
          <p className="mt-[2px] mb-0 text-[12px] tabular-nums text-ink-muted">
            {services.length} dari {limit} Service di Project ini
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            className="supabase-btn-green"
            onClick={() => {
              action.clearError();
              setModalOpen(true);
            }}
            disabled={atLimit || busy}
            title={atLimit ? `Kuota ${limit} Service tercapai` : undefined}
          >
            <Plus className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Service baru</span>
          </button>
        )}
      </div>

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

      {/* Services List / Empty State */}
      {loading ? (
        <div className="grid grid-cols-1 gap-[12px]">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="min-h-[120px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px]"
              aria-hidden="true"
            >
              <div className="mb-3 h-4 w-36 animate-pulse rounded bg-[var(--color-surface-raised)]" />
              <div className="mb-4 h-3 w-48 animate-pulse rounded bg-[var(--color-surface-raised)]" />
              <div className="h-3 w-24 animate-pulse rounded bg-[var(--color-surface-raised)]" />
            </div>
          ))}
        </div>
      ) : services.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-[var(--color-border)] px-[24px] py-[56px] text-center">
          <div
            className="flex h-[44px] w-[44px] items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)]"
            aria-hidden="true"
          >
            <Container className="h-6 w-6 text-ink-muted" strokeWidth={1.5} />
          </div>
          <h3 className="mt-[12px] mb-0 text-[14px] font-medium text-ink">Belum ada Service</h3>
          <p className="mt-[4px] mb-[20px] max-w-[460px] text-[12.5px] leading-[1.5] text-ink-muted">
            Deploy aplikasi Next.js fullstack, API Node.js, atau container Docker kustom dari
            repository Git publik.
          </p>
          {canManage && (
            <button
              type="button"
              className="supabase-btn-green"
              onClick={() => setModalOpen(true)}
              disabled={atLimit}
            >
              <Plus className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Deploy Service pertama</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-[12px]">
          {services.map((service) => {
            return (
              <article
                key={service.id}
                className="flex min-w-0 flex-col rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[16px] py-[14px] [transition:border-color_150ms] hover:border-[#3e443e]"
              >
                <div className="flex flex-wrap items-center justify-between gap-[12px]">
                  <div className="flex min-w-0 items-center gap-[10px]">
                    <div
                      className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control bg-[var(--color-surface-raised)]"
                      aria-hidden="true"
                    >
                      <Container className="h-4 w-4 text-accent" strokeWidth={1.5} />
                    </div>
                    <div className="min-w-0">
                      <Link
                        href={`/dashboard/services/${service.id}`}
                        className="block truncate text-[14px] font-medium text-ink no-underline [transition:color_150ms] hover:text-accent"
                      >
                        {service.name}
                      </Link>
                      <a
                        href={service.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-[2px] inline-flex items-center gap-[4px] font-mono text-[11.5px] text-ink-muted no-underline [transition:color_120ms] hover:text-ink-console"
                      >
                        <span className="truncate">{service.platformHostname}</span>
                        <ExternalLink className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                      </a>
                    </div>
                  </div>

                  <div className="flex items-center gap-[12px]">
                    <span
                      className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${
                        statusToneClass[SERVICE_STATUS[service.status].tone]
                      }`}
                    >
                      <span
                        className="h-[6px] w-[6px] rounded-full bg-current"
                        aria-hidden="true"
                      />
                      {SERVICE_STATUS[service.status].label}
                    </span>

                    {canManage && (
                      <button
                        type="button"
                        className={serviceDeleteButtonClass}
                        onClick={() => {
                          setDeleteTarget(service);
                          setDeleteConfirm("");
                        }}
                        title={`Hapus ${service.name}`}
                        aria-label={`Hapus ${service.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-[12px] flex flex-wrap items-center gap-[16px] border-t border-[var(--color-border)] pt-[10px] text-[11.5px] text-ink-muted">
                  <span className="flex items-center gap-[6px]">
                    <GitBranch className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    <span className="font-mono">{service.branch}</span>
                  </span>
                  <span className="flex items-center gap-[6px]">
                    <Server className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    <span className="font-mono tabular-nums">:{service.containerPort}</span>
                  </span>
                  <span className="flex items-center gap-[6px]">
                    <Cpu className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    <span className="font-mono tabular-nums">
                      {service.cpuLimit} vCPU · {service.memoryLimitMb} MB
                    </span>
                  </span>

                  <Link
                    href={`/dashboard/services/${service.id}`}
                    className="ml-auto inline-flex items-center gap-[4px] text-[12px] font-medium text-ink-console no-underline [transition:color_150ms] hover:text-accent"
                  >
                    Kelola
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal: Create Service */}
      {modalOpen && (
        <ModalDialog
          labelledBy="create-service-title"
          onClose={() => setModalOpen(false)}
          className={modalChromeClass}
        >
          <div className="flex items-center justify-between border-b border-[var(--color-border)] px-[20px] py-[16px]">
            <h2 id="create-service-title" className="m-0 text-[15px] font-medium text-ink">
              Service baru
            </h2>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setModalOpen(false)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <form onSubmit={submit}>
            <div className="space-y-[16px] p-[20px]">
              <p className="m-0 text-[12.5px] leading-[1.5] text-ink-muted">
                Setiap Service di-build dari repository Git publik dan berjalan sebagai container
                Docker terisolasi dengan subdomain sendiri.
              </p>
              <div>
                <label htmlFor="service-name-input" className={fieldLabelClass}>
                  Nama Service
                </label>
                <input
                  id="service-name-input"
                  value={form.name}
                  maxLength={80}
                  required
                  placeholder="mis. web-frontend"
                  onChange={(e) => update("name", e.target.value)}
                  className={inputClass}
                  autoFocus
                />
              </div>

              <div>
                <label htmlFor="repo-url-input" className={fieldLabelClass}>
                  URL repository Git (HTTPS publik)
                </label>
                <input
                  id="repo-url-input"
                  value={form.repoUrl}
                  type="url"
                  required
                  placeholder="https://github.com/org/repo"
                  onChange={(e) => update("repoUrl", e.target.value)}
                  className={inputClass}
                />
                <p className="mt-[6px] mb-0 text-[11.5px] leading-[1.5] text-ink-muted">
                  Dockerfile tidak wajib: situs statis dan Project Node.js/Next.js dideteksi
                  otomatis. Menempel URL folder (…/tree/main/app) hanya mem-build folder itu.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-[12px]">
                <div>
                  <label htmlFor="branch-input" className={fieldLabelClass}>
                    Branch Git
                  </label>
                  <input
                    id="branch-input"
                    value={form.branch}
                    placeholder="main"
                    onChange={(e) => update("branch", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="port-input" className={fieldLabelClass}>
                    Port container
                  </label>
                  <input
                    id="port-input"
                    value={form.containerPort}
                    inputMode="numeric"
                    placeholder="3000"
                    onChange={(e) => update("containerPort", e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-[12px]">
                <div>
                  <label htmlFor="dockerfile-input" className={fieldLabelClass}>
                    Path Dockerfile (opsional)
                  </label>
                  <input
                    id="dockerfile-input"
                    value={form.dockerfilePath}
                    placeholder="Dockerfile"
                    onChange={(e) => update("dockerfilePath", e.target.value)}
                    className={`${inputClass} font-mono text-[12px]`}
                  />
                </div>
                <div>
                  <label htmlFor="health-input" className={fieldLabelClass}>
                    Path health check (opsional)
                  </label>
                  <input
                    id="health-input"
                    value={form.healthPath}
                    placeholder="/health"
                    onChange={(e) => update("healthPath", e.target.value)}
                    className={`${inputClass} font-mono text-[12px]`}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-[8px] border-t border-[var(--color-border)] px-[20px] py-[14px]">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setModalOpen(false)}
                disabled={busy}
              >
                Batal
              </button>
              <button
                type="submit"
                className="supabase-btn-green"
                disabled={busy || !form.name.trim() || !form.repoUrl.trim()}
              >
                {busy ? (
                  <>
                    <Loader2
                      className="mr-[6px] h-3.5 w-3.5 animate-spin"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    Membuat…
                  </>
                ) : (
                  "Buat Service"
                )}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Modal: Delete Service Confirmation */}
      {deleteTarget && (
        <ModalDialog
          labelledBy="delete-service-dialog-title"
          onClose={() => setDeleteTarget(null)}
          className={modalChromeClass}
        >
          <div className="flex items-center justify-between border-b border-[var(--color-border)] px-[20px] py-[16px]">
            <div className="flex items-center gap-[8px] text-[var(--color-danger)]">
              <AlertTriangle className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <h2 id="delete-service-dialog-title" className="m-0 text-[15px] font-medium">
                Hapus Service
              </h2>
            </div>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setDeleteTarget(null)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <form onSubmit={handleDelete}>
            <div className="space-y-[16px] p-[20px]">
              <p className="m-0 text-[12.5px] leading-[1.5] text-ink-muted">
                Tindakan ini menghentikan container secara permanen dan menghapus semua Deployment
                untuk <strong className="font-medium text-ink">{deleteTarget.name}</strong>.
              </p>
              <div>
                <label htmlFor="delete-service-confirm-input" className={fieldLabelClass}>
                  Ketik <strong className="font-medium text-ink">{deleteTarget.name}</strong> untuk
                  konfirmasi
                </label>
                <input
                  id="delete-service-confirm-input"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder={deleteTarget.name}
                  className={`${inputClass} focus:border-[var(--color-danger)]`}
                  autoFocus
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-[8px] border-t border-[var(--color-border)] px-[20px] py-[14px]">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setDeleteTarget(null)}
                disabled={busy}
              >
                Batal
              </button>
              <button
                type="submit"
                className={dangerButtonClass}
                disabled={busy || deleteConfirm !== deleteTarget.name}
              >
                {busy ? "Menghapus…" : "Hapus Service"}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
