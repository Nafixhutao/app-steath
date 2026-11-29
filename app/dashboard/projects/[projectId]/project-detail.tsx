"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Boxes,
  Container,
  Database,
  HardDrive,
  Settings,
  Copy,
  Check,
  ChevronRight,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { useActiveMember } from "@/lib/auth-client";
import {
  deleteProject,
  getProject,
  updateProject,
  type ProjectSummary,
} from "@/lib/projects-client";
import { getError, useResource } from "@/lib/resource";
import { useToast } from "@/components/toast-context";
import { ServicesPanel } from "./services-panel";
import { DatabasePanel } from "./database-panel";
import { StoragePanel } from "./storage-panel";

import { dangerButtonClass, secondaryButtonClass } from "@/components/ui-classes";

type ProjectTab = "services" | "database" | "storage" | "settings";

/**
 * The Project summary may gain a Storage bucket count before this panel does;
 * reading it optionally keeps the tab honest without changing the client type.
 */
type ProjectWithStorageCount = ProjectSummary & { storageBucketCount?: number };

/** The engine named in the Project header, or `Tanpa Database` when there is none. */
function databaseLabel(engine: string | null, count: number): string {
  if (count === 0) {
    return "Tanpa Database";
  }

  return engine === "mysql" ? "MySQL 8" : "PostgreSQL 16";
}

function tabClass(active: boolean): string {
  return [
    "inline-flex items-center gap-[8px] h-[38px] py-0 px-[14px] text-[13px] font-medium",
    "bg-transparent border-0 border-b-2 cursor-pointer",
    "[transition:color_150ms,border-color_150ms]",
    active
      ? "text-ink border-b-[var(--color-accent)]"
      : "text-ink-muted border-b-transparent hover:text-ink-console",
  ].join(" ");
}

export function ProjectDetail({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const { data: activeMember } = useActiveMember();

  const [activeTab, setActiveTab] = useState<ProjectTab>("services");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);

  // Rename and delete failures share one slot next to the load error.
  const [actionError, setActionError] = useState("");
  // Null means the edit form follows the server values; typing detaches it.
  const [draft, setDraft] = useState<{ name: string; slug: string } | null>(null);
  // Better Auth stores multiple roles as a comma-separated string, so check the
  // parsed set rather than the raw value.
  const canManage =
    activeMember?.role
      .split(",")
      .some((role) => role.trim() === "owner" || role.trim() === "admin") ?? false;

  const panel = useResource(() => getProject(projectId), [projectId]);
  const project: ProjectSummary | null = panel.data;
  const loading = panel.loading;
  const error = panel.error;
  const name = draft?.name ?? project?.name ?? "";
  const slug = draft?.slug ?? project?.slug ?? "";
  const storageBucketCount = (project as ProjectWithStorageCount | null)?.storageBucketCount ?? 0;

  const refreshSummary = panel.refresh;

  function copySlug(text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedSlug(true);
        toast.success("Slug disalin", text);
        setTimeout(() => setCopiedSlug(false), 2000);
      });
    }
  }

  async function rename(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      const updated = await updateProject(projectId, {
        name: name.trim(),
        slug: slug.trim(),
      });
      panel.setData(updated);
      setDraft(null);
      toast.success("Project diperbarui", "Perubahan nama dan slug tersimpan.");
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      await deleteProject(projectId, confirmation);
      toast.success("Project dihapus", `"${project?.name}" sudah dihapus.`);
      router.push("/dashboard/projects");
    } catch (cause) {
      setActionError(getError(cause));
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="pt-[24px] pb-[64px] px-[32px] max-w-[1300px] my-0 mx-auto w-full [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:pb-[48px]">
        <div className="project-detail-header-skeleton" role="status" aria-label="Memuat Project">
          <div className="mb-[16px] h-4 w-40 rounded bg-[var(--color-surface-raised)] animate-pulse" />
          <div className="mb-[8px] h-8 w-64 rounded bg-[var(--color-surface-raised)] animate-pulse" />
          <div className="h-4 w-32 rounded bg-[var(--color-surface-raised)] animate-pulse" />
        </div>
        <div className="project-tabs-skeleton mt-[24px]">
          <div className="mb-[24px] h-10 w-80 rounded-control bg-[var(--color-surface-raised)] animate-pulse" />
          <div className="h-64 w-full rounded-card bg-[var(--color-surface-raised)] animate-pulse" />
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="pt-[24px] pb-[64px] px-[32px] max-w-[1300px] my-0 mx-auto w-full [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:pb-[48px]">
        <div className="project-empty-state flex flex-col items-center text-center py-[56px] px-[24px]">
          <Boxes
            className="mb-[12px] h-10 w-10 text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="m-0 text-[16px] font-medium text-ink">Project tidak ditemukan</h2>
          <p className="mt-[6px] mb-[20px] max-w-[460px] text-[13px] leading-[1.5] text-ink-muted">
            Project ini tidak ada di Organization aktif, atau kamu tidak punya izin untuk
            melihatnya.
          </p>
          <Link href="/dashboard/projects" className={secondaryButtonClass}>
            Kembali ke Project
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-[24px] pb-[64px] px-[32px] max-w-[1300px] my-0 mx-auto w-full [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:pb-[48px]">
      {/* Top Header */}
      <header className="border-b border-[var(--color-border)] mb-[24px]">
        <nav
          className="mb-[16px] flex items-center gap-[8px] text-[12.5px]"
          aria-label="Jejak navigasi"
        >
          <Link
            href="/dashboard/projects"
            className="text-ink-muted hover:text-ink-console no-underline [transition:color_120ms]"
          >
            Project
          </Link>
          <ChevronRight className="h-3 w-3 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          <span className="font-medium text-ink-console">{project.name}</span>
        </nav>

        <div className="mb-[20px] flex flex-wrap items-start justify-between gap-[16px]">
          <div className="flex min-w-0 items-center gap-[12px]">
            <div
              className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)]"
              aria-hidden="true"
            >
              <Boxes className="h-[18px] w-[18px] text-accent" strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-[10px]">
                <h1 className="m-0 truncate text-[24px] font-semibold leading-[1.25] text-ink">
                  {project.name}
                </h1>
                <span
                  className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${
                    project.status === "active" ? "text-accent" : "text-ink-muted"
                  }`}
                >
                  <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
                  {project.status === "active" ? "Aktif" : "Kosong"}
                </span>
              </div>
              <div className="mt-[4px] flex items-center gap-[6px]">
                <code className="rounded-control-sm border border-[var(--color-border)] bg-[var(--color-surface)] px-[6px] py-[2px] font-mono text-[11.5px] text-ink-muted">
                  {project.slug}
                </code>
                <button
                  type="button"
                  className="inline-flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-control-sm border border-transparent bg-transparent text-ink-muted [transition:background-color_120ms,color_120ms] hover:bg-[var(--color-surface-raised)] hover:text-ink-console"
                  onClick={() => copySlug(project.slug)}
                  title="Salin slug Project"
                  aria-label="Salin slug Project"
                >
                  {copiedSlug ? (
                    <Check className="h-3 w-3 text-accent" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-[16px] text-[12px] text-ink-muted">
            <span className="inline-flex items-center gap-[6px]">
              <Container className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span className="tabular-nums text-ink-console">{project.serviceCount}</span>
              <span>Service</span>
            </span>
            <span className="h-[12px] w-px bg-[var(--color-border)]" aria-hidden="true" />
            <span className="inline-flex items-center gap-[6px]">
              <Database className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span className="font-mono text-[11.5px] text-ink-console">
                {databaseLabel(project.databaseEngine, project.databaseCount)}
              </span>
            </span>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-[4px]" role="tablist" aria-label="Bagian Project">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "services"}
            aria-controls="panel-services"
            id="tab-services"
            className={tabClass(activeTab === "services")}
            onClick={() => setActiveTab("services")}
          >
            <Container className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Service</span>
            <span className="font-mono text-[11px] tabular-nums text-ink-muted">
              {project.serviceCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "database"}
            aria-controls="panel-database"
            id="tab-database"
            className={tabClass(activeTab === "database")}
            onClick={() => setActiveTab("database")}
          >
            <Database className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Database</span>
            <span
              className={`h-[6px] w-[6px] rounded-full ${
                project.databaseCount > 0 ? "bg-accent" : "bg-ink-muted"
              }`}
              title={project.databaseCount > 0 ? "Sudah dibuat" : "Belum ada"}
            />
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "storage"}
            aria-controls="panel-storage"
            id="tab-storage"
            className={tabClass(activeTab === "storage")}
            onClick={() => setActiveTab("storage")}
          >
            <HardDrive className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Storage</span>
            <span
              className={`h-[6px] w-[6px] rounded-full ${
                storageBucketCount > 0 ? "bg-accent" : "bg-ink-muted"
              }`}
              title={storageBucketCount > 0 ? "Sudah dibuat" : "Belum ada"}
            />
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "settings"}
            aria-controls="panel-settings"
            id="tab-settings"
            className={tabClass(activeTab === "settings")}
            onClick={() => setActiveTab("settings")}
          >
            <Settings className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Pengaturan</span>
          </button>
        </div>
      </header>

      {/* Global Alerts */}
      {error || actionError ? (
        <div
          className="my-4 rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          <span>{error || actionError}</span>
          {error ? (
            <span className="mt-[4px] block text-[12px] text-ink-muted">Coba lagi.</span>
          ) : null}
        </div>
      ) : null}

      {/* Tab Panels */}
      <main className="min-h-[400px]">
        {activeTab === "services" && (
          <div id="panel-services" role="tabpanel" aria-labelledby="tab-services">
            <ServicesPanel
              projectId={project.id}
              canManage={canManage}
              onChanged={() => void refreshSummary()}
            />
          </div>
        )}

        {activeTab === "database" && (
          <div id="panel-database" role="tabpanel" aria-labelledby="tab-database">
            <DatabasePanel
              projectId={project.id}
              projectName={project.name}
              canManage={canManage}
              onChanged={() => void refreshSummary()}
            />
          </div>
        )}

        {activeTab === "storage" && (
          <div id="panel-storage" role="tabpanel" aria-labelledby="tab-storage">
            <StoragePanel projectId={project.id} canManage={canManage} />
          </div>
        )}

        {activeTab === "settings" && (
          <div
            id="panel-settings"
            role="tabpanel"
            aria-labelledby="tab-settings"
            className="space-y-[16px]"
          >
            {/* General Settings */}
            <section className="overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
              <div className="border-b border-[var(--color-border)] px-[20px] py-[16px]">
                <h2 className="m-0 text-[14px] font-medium text-ink">Pengaturan umum</h2>
                <p className="mt-[4px] mb-0 text-[12px] leading-[1.5] text-ink-muted">
                  Ubah nama tampilan Project dan slug URL uniknya.
                </p>
              </div>

              {canManage ? (
                <form onSubmit={rename} className="p-[20px]">
                  <div className="grid grid-cols-1 gap-[16px] md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="edit-project-name"
                        className="mb-[6px] block text-[12.5px]! text-ink-muted!"
                      >
                        Nama Project
                      </label>
                      <input
                        id="edit-project-name"
                        value={name}
                        maxLength={80}
                        required
                        onChange={(e) => setDraft({ name: e.target.value, slug })}
                        className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] py-0 text-[13px] text-ink outline-none [transition:border-color_150ms] focus:border-[var(--color-accent)]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="edit-project-slug"
                        className="mb-[6px] block text-[12.5px]! text-ink-muted!"
                      >
                        Slug Project
                      </label>
                      <input
                        id="edit-project-slug"
                        value={slug}
                        maxLength={40}
                        required
                        onChange={(e) => setDraft({ name, slug: e.target.value })}
                        className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] py-0 font-mono text-[12.5px] text-ink outline-none [transition:border-color_150ms] focus:border-[var(--color-accent)]"
                      />
                    </div>
                  </div>

                  <div className="mt-[20px] flex items-center justify-end border-t border-[var(--color-border)] pt-[16px]">
                    <button
                      type="submit"
                      className="supabase-btn-green"
                      disabled={
                        busy ||
                        !name.trim() ||
                        !slug.trim() ||
                        (name.trim() === project.name && slug.trim() === project.slug)
                      }
                    >
                      {busy ? (
                        <>
                          <Loader2
                            className="mr-[6px] h-3.5 w-3.5 animate-spin"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                          Menyimpan…
                        </>
                      ) : (
                        "Simpan"
                      )}
                    </button>
                  </div>
                </form>
              ) : (
                <p className="m-0 px-[20px] py-[20px] text-[12.5px] text-ink-muted">
                  Hanya owner atau admin yang bisa mengganti nama Project ini.
                </p>
              )}
            </section>

            {/* Danger Zone */}
            {canManage && (
              <section className="overflow-hidden rounded-card border border-[rgba(239,95,107,0.28)] bg-[var(--color-surface)]">
                <div className="border-b border-[rgba(239,95,107,0.18)] px-[20px] py-[16px]">
                  <div className="flex items-center gap-[8px]">
                    <AlertTriangle
                      className="h-4 w-4 text-[var(--color-danger)]"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <h2 className="m-0 text-[14px] font-medium text-[var(--color-danger)]">
                      Hapus Project
                    </h2>
                  </div>
                  <p className="mt-[6px] mb-0 text-[12px] leading-[1.5] text-ink-muted">
                    Menghapus permanen Project ini beserta seluruh Service, data Database, Volume
                    persisten, dan Backup-nya. Tindakan ini tidak bisa dibatalkan.
                  </p>
                </div>

                <form onSubmit={remove} className="p-[20px]">
                  <div className="max-w-md">
                    <label
                      htmlFor="delete-confirm-input"
                      className="mb-[6px] block text-[12.5px]! text-ink-muted!"
                    >
                      Ketik <strong className="font-medium text-ink">{project.name}</strong> untuk
                      konfirmasi
                    </label>
                    <input
                      id="delete-confirm-input"
                      value={confirmation}
                      onChange={(e) => setConfirmation(e.target.value)}
                      placeholder={project.name}
                      autoComplete="off"
                      required
                      className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] py-0 text-[13px] text-ink outline-none [transition:border-color_150ms] focus:border-[var(--color-danger)]"
                    />
                  </div>

                  <div className="mt-[20px] flex items-center justify-end border-t border-[rgba(239,95,107,0.18)] pt-[16px]">
                    <button
                      type="submit"
                      className={dangerButtonClass}
                      disabled={busy || confirmation !== project.name}
                    >
                      {busy ? "Menghapus…" : "Hapus Project"}
                    </button>
                  </div>
                </form>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
