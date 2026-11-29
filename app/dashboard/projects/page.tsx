"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Boxes,
  Plus,
  Search,
  LayoutGrid,
  List,
  ChevronDown,
  X,
  Database,
  Layers,
  ArrowUpRight,
} from "lucide-react";
import { useActiveMember, useActiveOrganization } from "@/lib/auth-client";
import { createProject, listProjects, type ProjectSummary } from "@/lib/projects-client";
import { QUOTAS } from "@/lib/platform/quota-limits";
import { getError, useResource } from "@/lib/resource";
import { MAX_SLUG_LENGTH, slugify } from "@/lib/slug";
import { useToast } from "@/components/toast-context";
import { ModalDialog } from "@/components/supabase-modal";

import {
  filterSelectClass,
  modalCloseClass,
  secondaryButtonClass,
  spacedSecondaryButtonClass,
} from "@/components/ui-classes";

export const createProjectCtaClass = [
  "inline-flex items-center gap-[8px] min-h-[36px] py-[8px] px-[14px] rounded-control border-0",
  "bg-[var(--color-accent)] text-[#07130d] text-[13px]! font-medium! cursor-pointer whitespace-nowrap",
  "[transition:background-color_150ms_ease,transform_100ms_ease]",
  "[&:hover:not(:disabled)]:bg-[var(--color-accent-hover)]",
  "[&:active:not(:disabled)]:scale-[0.99]",
  "disabled:opacity-[0.45] disabled:cursor-not-allowed",
].join(" ");

export const projectsListTableClass = [
  "w-full text-left text-[13px] [&_th]:px-[16px] [&_th]:py-[10px]",
  "[&_th]:bg-[var(--color-surface)] [&_th]:text-ink-muted [&_th]:font-normal [&_th]:text-[12px]",
  "[&_th]:border-b [&_th]:border-[var(--color-border)] [&_td]:px-[16px]",
  "[&_td]:py-[12px] [&_td]:border-b [&_td]:border-[var(--color-border)] [&_td]:text-ink-console",
  "[&_tr:last-child>td]:border-b-0 [&_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
].join(" ");

export default function ProjectsPage() {
  const { toast } = useToast();
  const { data: organization } = useActiveOrganization();
  const { data: activeMember } = useActiveMember();
  const organizationId = organization?.id;
  const canManage =
    activeMember?.role
      .split(",")
      .some((role) => role.trim() === "owner" || role.trim() === "admin") ?? false;
  const limit = QUOTAS.projectsPerOrganization;

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "empty">("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  const projects = useResource(() => listProjects(), [organizationId], {
    enabled: Boolean(organizationId),
  });
  const projectList: ProjectSummary[] = useMemo(() => projects.data ?? [], [projects.data]);
  const atLimit = projectList.length >= limit;

  const totalDatabases = useMemo(
    () => projectList.reduce((acc, p) => acc + (p.databaseCount || 0), 0),
    [projectList],
  );

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projectList.filter((p) => {
      if (statusFilter === "active" && p.status !== "active") return false;
      if (statusFilter === "empty" && p.status !== "empty") return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q);
    });
  }, [projectList, search, statusFilter]);

  async function handleCreateProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFormError("");
    try {
      const createdName = name.trim();
      await createProject({ name: createdName, slug: slug.trim() || undefined });
      setName("");
      setSlug("");
      setSlugEdited(false);
      setModalOpen(false);
      toast.success("Project dibuat", `"${createdName}" siap dipakai.`);
      await projects.refresh();
    } catch (cause) {
      setFormError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  const usageRows = [
    { label: "Egress", value: "0 / 5 GB", percent: 0 },
    {
      label: "Ukuran Database",
      value: `${totalDatabases > 0 ? totalDatabases * 10 : 0} / 500 MB`,
      percent: Math.min(100, Math.round(((totalDatabases * 10) / 500) * 100)),
    },
    { label: "Pengguna aktif bulanan", value: "0 / 50.000", percent: 0 },
    { label: "Penyimpanan file", value: "0 / 1 GB", percent: 0 },
    { label: "Log ingestion", value: "0 / 1 GB", percent: 0 },
    { label: "Log query", value: "0 / 100 GB", percent: 0 },
  ];

  return (
    <div className="mx-auto w-full max-w-[1440px] px-[32px] pb-[64px] pt-[32px] [@media(max-width:640px)]:px-[20px] [@media(max-width:640px)]:pt-[24px]">
      <header className="mb-[24px] flex flex-wrap items-end justify-between gap-[12px]">
        <div>
          <h1 className="m-0 text-[24px]! font-semibold! tracking-[-0.01em]! text-ink">Project</h1>
          <p className="mt-[4px] text-[13px] text-ink-muted">
            Semua Project dan Service di Organization ini.
          </p>
        </div>
        <span className="text-[12px] text-ink-muted tabular-nums">
          {projectList.length} / {limit} Project
        </span>
      </header>

      {projects.error ? (
        <div
          className="dashboard-alert is-error mb-[16px] rounded-card border border-[#8f3d48] bg-[#321a20] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {projects.error}
        </div>
      ) : null}

      <div className="mb-[24px] flex flex-wrap items-center justify-between gap-[12px]">
        <div className="flex flex-wrap items-center gap-[8px]">
          <div className="relative flex w-[240px] items-center">
            <Search
              className="pointer-events-none absolute left-[10px] h-4 w-4 text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="search"
              placeholder="Cari Project"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-[34px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] py-0 pl-[32px] pr-[28px] text-[13px]! text-ink-console outline-none transition-colors focus:border-[var(--color-accent)]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-[8px] flex cursor-pointer border-0 bg-transparent p-[2px] text-ink-muted hover:text-ink"
                aria-label="Hapus pencarian"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>

          <div className="relative flex items-center">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "empty")}
              className={filterSelectClass}
              aria-label="Filter status Project"
            >
              <option value="all">Status: Semua</option>
              <option value="active">Status: Aktif</option>
              <option value="empty">Status: Kosong</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-[8px] h-[14px] w-[14px] text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </div>

          <span className="inline-flex h-[34px] select-none items-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] text-[13px] text-ink-muted">
            Urut: nama
          </span>
        </div>

        <div className="flex items-center gap-[8px]">
          <div className="flex items-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] p-[2px]">
            <button
              type="button"
              className={`flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-control-sm border-0 transition-colors ${viewMode === "grid" ? "bg-[var(--color-surface-raised)] text-ink" : "bg-transparent text-ink-muted hover:text-ink-console"}`}
              onClick={() => setViewMode("grid")}
              aria-label="Tampilan grid"
              title="Tampilan grid"
            >
              <LayoutGrid className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className={`flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-control-sm border-0 transition-colors ${viewMode === "list" ? "bg-[var(--color-surface-raised)] text-ink" : "bg-transparent text-ink-muted hover:text-ink-console"}`}
              onClick={() => setViewMode("list")}
              aria-label="Tampilan daftar"
              title="Tampilan daftar"
            >
              <List className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <button
            type="button"
            className={createProjectCtaClass}
            onClick={() => {
              setFormError("");
              setModalOpen(true);
            }}
            disabled={!canManage || atLimit}
            title={atLimit ? `Batas ${limit} Project tercapai` : undefined}
          >
            <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Project baru</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_320px] items-start gap-[24px] [@media(max-width:1024px)]:grid-cols-1">
        <div className="min-w-0">
          {projects.loading ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-[16px]">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="flex min-h-[112px] flex-col justify-between rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px]"
                  aria-hidden="true"
                >
                  <div className="space-y-2">
                    <div className="h-4 w-3/4 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                    <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                  </div>
                  <div className="mt-[16px] h-3 w-24 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                </div>
              ))}
            </div>
          ) : projectList.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[32px] py-[64px] text-center">
              <Boxes
                className="mb-[16px] h-7 w-7 text-ink-muted"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <h2 className="m-0 mb-[6px] text-[16px] font-medium text-ink">Belum ada Project</h2>
              <p className="mb-[20px] text-[13px] text-ink-muted">
                Satu Project menampung Service, Database, dan Domain untuk satu aplikasi.
              </p>
              <button
                type="button"
                className={createProjectCtaClass}
                onClick={() => setModalOpen(true)}
                disabled={!canManage || atLimit}
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                <span>Project baru</span>
              </button>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[24px] py-[40px] text-center">
              <p className="text-[13px] text-ink-console">
                Tidak ada Project yang cocok dengan &ldquo;{search}&rdquo;.
              </p>
              <button
                type="button"
                className={spacedSecondaryButtonClass}
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                }}
              >
                Reset filter
              </button>
            </div>
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-[16px]">
              {filteredProjects.map((project) => (
                <Link
                  key={project.id}
                  href={`/dashboard/projects/${project.id}`}
                  className="group flex min-h-[112px] flex-col justify-between rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px] no-underline transition-colors hover:border-[#3e443e] hover:bg-[var(--color-surface-raised)]"
                >
                  <div className="flex items-start justify-between gap-[12px]">
                    <div className="min-w-0">
                      <h3 className="m-0 truncate text-[14px] font-medium text-ink">
                        {project.name}
                      </h3>
                      <p className="m-0 mt-[2px] truncate font-mono text-[12px] text-ink-muted">
                        {project.slug}
                      </p>
                    </div>
                    <ArrowUpRight
                      className="mt-[2px] h-4 w-4 flex-none text-ink-muted transition-colors group-hover:text-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </div>

                  <div className="mt-[16px] flex items-center gap-[12px] border-t border-[var(--color-border)] pt-[10px] text-[12px] text-ink-muted">
                    <span className="flex items-center gap-[5px]">
                      <Layers className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      {project.serviceCount} Service
                    </span>
                    <span className="flex items-center gap-[5px]">
                      <Database className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      {project.databaseCount} Database
                    </span>
                    <span className="ml-auto flex items-center gap-[5px]">
                      <span
                        className={`h-[6px] w-[6px] rounded-full ${project.status === "active" ? "bg-accent" : "bg-[#4a514a]"}`}
                        aria-hidden="true"
                      />
                      {project.status === "active" ? "Aktif" : "Kosong"}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
              <table className={projectsListTableClass}>
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Service</th>
                    <th>Database</th>
                    <th>Status</th>
                    <th className="text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProjects.map((project) => (
                    <tr key={project.id}>
                      <td>
                        <Link
                          href={`/dashboard/projects/${project.id}`}
                          className="font-medium text-ink-console transition-colors hover:text-accent"
                        >
                          {project.name}
                          <small className="block font-mono text-[11.5px] text-ink-muted">
                            {project.slug}
                          </small>
                        </Link>
                      </td>
                      <td className="tabular-nums">{project.serviceCount}</td>
                      <td>
                        {project.databaseCount > 0
                          ? project.databaseEngine === "mysql"
                            ? "MySQL 8"
                            : "PostgreSQL 16"
                          : "Tidak ada"}
                      </td>
                      <td>
                        <span className="inline-flex items-center gap-[6px] text-[12px] text-ink-console">
                          <span
                            className={`h-[6px] w-[6px] rounded-full ${project.status === "active" ? "bg-accent" : "bg-[#4a514a]"}`}
                            aria-hidden="true"
                          />
                          {project.status === "active" ? "Aktif" : "Kosong"}
                        </span>
                      </td>
                      <td className="text-right">
                        <Link
                          href={`/dashboard/projects/${project.id}`}
                          className="inline-flex items-center gap-[4px] text-[12px] text-ink-muted no-underline hover:text-ink"
                        >
                          <span>Buka</span>
                          <ArrowUpRight className="h-3 w-3" strokeWidth={1.5} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <aside className="min-w-0" aria-label="Kuota Organization">
          <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px]">
            <div className="mb-[16px] flex items-start justify-between gap-[12px]">
              <div>
                <h3 className="m-0 text-[13.5px] font-medium text-ink">Kuota Free</h3>
                <p className="m-0 mt-[2px] text-[12px] text-ink-muted">Siklus berjalan</p>
              </div>
              <button
                type="button"
                className="inline-flex cursor-pointer items-center justify-center whitespace-nowrap rounded-control border border-[var(--color-border)] bg-transparent px-[10px] py-[5px] text-[12px]! font-medium! text-ink-console transition-colors hover:bg-[var(--color-surface-raised)]"
              >
                Upgrade
              </button>
            </div>

            <div className="flex flex-col gap-[14px]">
              {usageRows.map((row) => (
                <div key={row.label} className="flex flex-col gap-[6px]">
                  <div className="flex items-center justify-between text-[12.5px]">
                    <span className="text-ink-muted">{row.label}</span>
                    <span className="font-medium text-ink-console tabular-nums">{row.value}</span>
                  </div>
                  <div className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-surface-raised)]">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-300"
                      style={{ width: `${row.percent}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {modalOpen && (
        <ModalDialog labelledBy="create-project-title" onClose={() => setModalOpen(false)}>
          <div className="supabase-modal-header flex items-center justify-between px-[20px] py-[18px]">
            <h2 id="create-project-title">Project baru</h2>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setModalOpen(false)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <form onSubmit={handleCreateProject}>
            <div className="supabase-modal-body">
              <p className="mb-4 text-[13px] text-ink-muted">
                Setiap Project punya environment terisolasi untuk Service dan satu Database
                PostgreSQL atau MySQL.
              </p>

              <div className="mb-4">
                <label
                  htmlFor="project-name-input"
                  className="mb-[6px] block text-[13px] font-medium text-ink-console"
                >
                  Nama Project
                </label>
                <input
                  id="project-name-input"
                  type="text"
                  required
                  placeholder="mis. API Toko"
                  maxLength={80}
                  value={name}
                  onChange={(event) => {
                    const value = event.target.value;
                    setName(value);
                    if (!slugEdited) setSlug(slugify(value));
                  }}
                  className="supabase-modal-input h-[38px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-console)] px-[12px] py-0 text-ink outline-none transition-colors focus:border-[var(--color-accent)]"
                  autoFocus
                />
              </div>

              <div>
                <label
                  htmlFor="project-slug-input"
                  className="mb-[6px] block text-[13px] font-medium text-ink-console"
                >
                  Slug
                </label>
                <input
                  id="project-slug-input"
                  type="text"
                  maxLength={MAX_SLUG_LENGTH}
                  placeholder="api-toko"
                  value={slug}
                  onChange={(event) => {
                    setSlugEdited(true);
                    setSlug(event.target.value);
                  }}
                  className="supabase-modal-input h-[38px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-console)] px-[12px] py-0 font-mono text-[13px] text-ink outline-none transition-colors focus:border-[var(--color-accent)]"
                />
                <p className="mt-[4px] text-[12px] text-ink-muted">
                  Dipakai di nama domain Service dan routing internal.
                </p>
              </div>

              {formError && (
                <p className="mt-3 text-[12px] text-[var(--color-danger)]">{formError}</p>
              )}
            </div>

            <div className="supabase-modal-footer">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setModalOpen(false)}
                disabled={busy}
              >
                Batal
              </button>
              <button type="submit" className="supabase-btn-green" disabled={busy || !name.trim()}>
                {busy ? "Membuat…" : "Buat Project"}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
