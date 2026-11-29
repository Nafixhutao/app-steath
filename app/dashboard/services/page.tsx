"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Search,
  X,
  ExternalLink,
  Plus,
  RefreshCw,
  LayoutGrid,
  List,
  GitBranch,
  Copy,
  Check,
  ArrowUpRight,
  Loader2,
} from "lucide-react";
import { useActiveMember, useActiveOrganization } from "@/lib/auth-client";
import { QUOTAS } from "@/lib/platform/quota-limits";
import { useResource } from "@/lib/resource";
import {
  listOrganizationServices,
  serviceStatusLabel,
  type OrganizationService,
  type ServiceStatus,
} from "@/lib/services-client";
import { listProjects, type ProjectSummary } from "@/lib/projects-client";
import { useToast } from "@/components/toast-context";
import { copyToClipboard } from "@/lib/clipboard";

import { filterSelectClass, secondaryButtonClass } from "@/components/ui-classes";

export const servicesTableClass = [
  "services-table [@media(max-width:720px)]:min-w-[680px] w-full text-left",
  "[&_thead_th]:px-[14px] [&_thead_th]:py-[10px] [&_thead_th]:text-[12px]",
  "[&_thead_th]:font-normal [&_thead_th]:text-ink-muted [&_thead_th]:border-b",
  "[&_thead_th]:border-[var(--color-border)] [&_thead_th]:bg-[var(--color-surface)]",
  "[&_tbody_td]:px-[14px] [&_tbody_td]:py-[11px] [&_tbody_td]:border-b",
  "[&_tbody_td]:border-[var(--color-border)] [&_tbody_td]:text-[13px] [&_tbody_td]:align-middle",
  "[&_tbody_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
].join(" ");

function statusTone(status: ServiceStatus): string {
  if (status === "running") return "text-accent";
  if (status === "deploying") return "text-[var(--color-warning)]";
  if (status === "failed") return "text-[var(--color-danger)]";
  if (status === "suspended") return "text-[var(--color-warning)]";
  return "text-ink-muted";
}

export default function ServicesPage() {
  const { toast } = useToast();
  const { data: organization } = useActiveOrganization();
  const { data: activeMember } = useActiveMember();
  const organizationId = organization?.id;
  const canManage =
    activeMember?.role
      .split(",")
      .some((role) => role.trim() === "owner" || role.trim() === "admin") ?? false;

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const servicesResource = useResource(() => listOrganizationServices(), [organizationId], {
    enabled: Boolean(organizationId),
  });
  const serviceList: OrganizationService[] = useMemo(
    () => servicesResource.data ?? [],
    [servicesResource.data],
  );

  const projectsResource = useResource(() => listProjects(), [organizationId], {
    enabled: Boolean(organizationId),
  });
  const projectList: ProjectSummary[] = useMemo(
    () => projectsResource.data ?? [],
    [projectsResource.data],
  );

  const loading = servicesResource.loading;
  const hasFilters = Boolean(search) || statusFilter !== "all" || projectFilter !== "all";

  const filteredServices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return serviceList.filter((service) => {
      if (statusFilter !== "all" && service.status !== statusFilter) return false;
      if (projectFilter !== "all" && service.projectId !== projectFilter) return false;
      if (!q) return true;
      return (
        service.name.toLowerCase().includes(q) ||
        service.projectName.toLowerCase().includes(q) ||
        service.repoUrl.toLowerCase().includes(q) ||
        service.platformHostname.toLowerCase().includes(q)
      );
    });
  }, [serviceList, search, statusFilter, projectFilter]);

  const groups = useMemo(() => {
    const byProject = new Map<string, { name: string; items: OrganizationService[] }>();
    for (const service of filteredServices) {
      const group = byProject.get(service.projectId) ?? { name: service.projectName, items: [] };
      group.items.push(service);
      byProject.set(service.projectId, group);
    }
    return Array.from(byProject, ([id, value]) => ({ id, ...value }));
  }, [filteredServices]);

  const runningCount = serviceList.filter((service) => service.status === "running").length;
  const deployingCount = serviceList.filter((service) => service.status === "deploying").length;
  const attentionCount = serviceList.filter(
    (service) => service.status === "failed" || service.status === "stopped",
  ).length;

  async function copyUrl(url: string, id: string) {
    if (!(await copyToClipboard(url))) {
      toast.error("Gagal menyalin", "Akses clipboard tidak tersedia.");
      return;
    }
    setCopiedId(id);
    toast.success("Tersalin", url);
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 2000);
  }

  function renderStatus(status: ServiceStatus) {
    return (
      <span
        className={`inline-flex shrink-0 items-center gap-[6px] text-[11.5px] font-medium ${statusTone(status)}`}
      >
        {status === "deploying" ? (
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        ) : (
          <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
        )}
        <span>{serviceStatusLabel(status)}</span>
      </span>
    );
  }

  function renderCopyButton(service: OrganizationService) {
    return (
      <button
        type="button"
        onClick={() => copyUrl(service.url, service.id)}
        className="inline-flex h-[24px] w-[24px] flex-none cursor-pointer items-center justify-center rounded-control-sm border-0 bg-transparent text-ink-muted hover:bg-[var(--color-surface-raised)] hover:text-ink-console"
        title="Salin URL HTTPS"
        aria-label={`Salin URL ${service.name}`}
      >
        {copiedId === service.id ? (
          <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        )}
      </button>
    );
  }

  function repoLabel(service: OrganizationService) {
    return service.repoUrl.replace(/^https?:\/\//, "").split("/")[0];
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] px-[32px] pb-[64px] pt-[32px] [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:pb-[48px] [@media(max-width:720px)]:pt-[24px]">
      <header className="mb-[20px] flex flex-wrap items-end justify-between gap-[16px]">
        <div className="min-w-0">
          <h1 className="m-0 text-[24px]! font-semibold! tracking-[-0.01em]! text-ink">Service</h1>
          <p className="mt-[4px] text-[13px] leading-[1.4] text-ink-muted">
            Container, build, dan routing publik untuk {organization?.name ?? "Organization ini"}.
          </p>
        </div>

        <div className="flex items-center gap-[8px]">
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => void servicesResource.refresh()}
            disabled={loading}
          >
            <RefreshCw
              className={`mr-[6px] h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>Muat ulang</span>
          </button>
          {canManage ? (
            <Link
              href="/dashboard/projects"
              className="supabase-btn-green inline-flex items-center"
              title="Pilih Project untuk men-deploy Service baru"
            >
              <Plus className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Service baru</span>
            </Link>
          ) : null}
        </div>
      </header>

      {servicesResource.error ? (
        <div
          className="mb-[16px] rounded-card border border-[#8f3d48] bg-[#321a20] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {servicesResource.error}
        </div>
      ) : null}

      <div
        className="mb-[20px] flex flex-wrap items-center gap-[12px_24px] border-y border-[var(--color-border)] py-[12px]"
        aria-label="Ringkasan Service"
      >
        <div className="flex items-baseline gap-[8px] text-[12px] text-ink-muted">
          <strong className="text-[18px] font-medium tabular-nums text-ink">
            {serviceList.length}
          </strong>
          <span>Service di {projectList.length} Project</span>
        </div>
        <div className="flex flex-wrap items-center gap-[16px]">
          <span className="inline-flex items-center gap-[7px] text-[12px] tabular-nums text-ink-muted">
            <span className="h-[6px] w-[6px] rounded-full bg-accent" aria-hidden="true" />
            {runningCount} berjalan
          </span>
          <span className="inline-flex items-center gap-[7px] text-[12px] tabular-nums text-ink-muted">
            {deployingCount} sedang deploy
          </span>
          <span className="inline-flex items-center gap-[7px] text-[12px] tabular-nums text-ink-muted">
            {attentionCount} perlu perhatian
          </span>
        </div>
        <span className="ml-auto font-mono text-[11.5px] text-ink-muted [@media(max-width:720px)]:ml-0">
          {serviceList.length} / {QUOTAS.servicesPerOrganization} dipakai
        </span>
      </div>

      <div className="mb-[20px] flex flex-wrap items-center justify-between gap-[12px]">
        <div className="flex flex-1 flex-wrap items-center gap-[10px]">
          <div className="relative w-full max-w-[340px]">
            <Search
              className="pointer-events-none absolute left-[12px] top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="search"
              placeholder="Cari nama, repo, atau hostname"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] py-0 pl-[36px] pr-[32px] text-[13px]! text-ink-console outline-none transition-colors focus:border-[var(--color-accent)]"
              aria-label="Cari Service"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-[10px] top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center border-0 bg-transparent p-[2px] text-ink-muted hover:text-ink-console"
                aria-label="Hapus pencarian"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className={filterSelectClass}
            aria-label="Filter status Service"
          >
            <option value="all">Status: Semua</option>
            <option value="running">Berjalan</option>
            <option value="deploying">Sedang deploy</option>
            <option value="stopped">Berhenti</option>
            <option value="failed">Gagal</option>
            <option value="suspended">Ditangguhkan</option>
            <option value="not_deployed">Belum di-deploy</option>
          </select>

          {projectList.length > 0 ? (
            <select
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
              className={filterSelectClass}
              aria-label="Filter Project"
            >
              <option value="all">Project: Semua</option>
              {projectList.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <div className="flex items-center gap-[12px]">
          <span className="whitespace-nowrap text-[12px] tabular-nums text-ink-muted">
            {filteredServices.length} ditampilkan
          </span>
          <div
            className="flex items-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] p-[2px]"
            role="group"
            aria-label="Mode tampilan"
          >
            <button
              type="button"
              className={`flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-control-sm border-0 transition-colors ${viewMode === "grid" ? "bg-[var(--color-surface-raised)] text-ink" : "bg-transparent text-ink-muted hover:text-ink-console"}`}
              onClick={() => setViewMode("grid")}
              aria-label="Tampilan grid"
              aria-pressed={viewMode === "grid"}
              title="Tampilan grid"
            >
              <LayoutGrid className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-control-sm border-0 transition-colors ${viewMode === "list" ? "bg-[var(--color-surface-raised)] text-ink" : "bg-transparent text-ink-muted hover:text-ink-console"}`}
              onClick={() => setViewMode("list")}
              aria-label="Tampilan daftar"
              aria-pressed={viewMode === "list"}
              title="Tampilan daftar"
            >
              <List className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {loading && serviceList.length === 0 ? (
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-[12px]"
          role="status"
          aria-label="Memuat Service"
        >
          {[1, 2, 3, 4].map((item) => (
            <div
              key={item}
              className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px]"
              aria-hidden="true"
            >
              <div className="mb-3 h-4 w-36 animate-pulse rounded bg-[var(--color-surface-raised)]" />
              <div className="mb-4 h-3 w-24 animate-pulse rounded bg-[var(--color-surface-raised)]" />
              <div className="h-3 w-2/3 animate-pulse rounded bg-[var(--color-surface-raised)]" />
            </div>
          ))}
        </div>
      ) : filteredServices.length === 0 ? (
        <div className="rounded-card border border-dashed border-[var(--color-border)] px-[20px] py-[48px] text-center">
          <h2 className="m-0 mb-[6px] text-[14px] font-medium text-ink">
            {hasFilters ? "Tidak ada Service yang cocok" : "Belum ada Service"}
          </h2>
          <p className="mx-auto mb-[18px] mt-0 max-w-[460px] text-[12.5px] leading-[1.5] text-ink-muted">
            {hasFilters
              ? "Hapus pencarian atau filter untuk melihat Service lainnya."
              : "Buat Project, lalu deploy Service dari repository Git. Routing HTTPS disiapkan otomatis."}
          </p>
          {hasFilters ? (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
                setProjectFilter("all");
              }}
            >
              Reset filter
            </button>
          ) : (
            <Link
              href="/dashboard/projects"
              className="supabase-btn-green inline-flex items-center"
            >
              <Plus className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Buka Project</span>
            </Link>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="flex flex-col">
          {groups.map((group) => (
            <section
              key={group.id}
              className="mb-[24px] last:mb-0"
              aria-label={`Project ${group.name}`}
            >
              <div className="mb-[8px] flex items-baseline gap-[8px]">
                <h2 className="m-0 text-[13px] font-medium text-ink-console">{group.name}</h2>
                <span className="font-mono text-[11px] text-ink-muted">{group.items.length}</span>
                <Link
                  href={`/dashboard/projects/${group.id}`}
                  className="ml-auto inline-flex items-center gap-[3px] text-[11.5px] text-ink-muted no-underline hover:text-ink"
                >
                  Buka Project
                  <ArrowUpRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                </Link>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-[12px]">
                {group.items.map((service) => (
                  <article
                    key={service.id}
                    className="flex min-w-0 flex-col rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[16px] py-[14px] transition-colors hover:border-[#3e443e]"
                  >
                    <div className="mb-[10px] flex items-start justify-between gap-[12px]">
                      <div className="min-w-0">
                        <Link
                          href={`/dashboard/services/${service.id}`}
                          className="block truncate text-[14px] font-medium text-ink no-underline hover:text-accent"
                          title={service.name}
                        >
                          {service.name}
                        </Link>
                        <div className="mt-[3px] flex min-w-0 items-center gap-[6px] text-[11.5px] text-ink-muted">
                          <GitBranch className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                          <span className="font-mono">{service.branch}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate" title={service.repoUrl}>
                            {repoLabel(service)}
                          </span>
                        </div>
                      </div>
                      {renderStatus(service.status)}
                    </div>

                    <div className="mb-[10px] flex min-w-0 items-center gap-[6px]">
                      <a
                        href={service.url}
                        target="_blank"
                        rel="noreferrer"
                        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[12px] text-ink-console no-underline hover:text-accent"
                        title="Buka Service di tab baru"
                      >
                        {service.platformHostname}
                      </a>
                      {renderCopyButton(service)}
                    </div>

                    <div className="mt-auto flex items-center justify-between gap-[10px] border-t border-[var(--color-border)] pt-[10px]">
                      <span className="whitespace-nowrap font-mono text-[11.5px] tabular-nums text-ink-muted">
                        {service.cpuLimit} vCPU · {service.memoryLimitMb} MB · :
                        {service.containerPort}
                      </span>
                      <Link
                        href={`/dashboard/services/${service.id}`}
                        className="inline-flex items-center gap-[4px] text-[12px] font-medium text-ink-console no-underline hover:text-accent"
                      >
                        Kelola
                        <ArrowUpRight
                          className="h-3.5 w-3.5"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] [@media(max-width:720px)]:overflow-x-auto">
          <table className={servicesTableClass}>
            <thead>
              <tr>
                <th scope="col">Service</th>
                <th scope="col">Status</th>
                <th scope="col">URL Platform</th>
                <th scope="col">Spesifikasi</th>
                <th scope="col">Port</th>
                <th scope="col" className="text-right">
                  Aksi
                </th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.id}>
                <tr>
                  <th
                    colSpan={6}
                    scope="rowgroup"
                    className="border-b border-[var(--color-border)] bg-[var(--color-console)] px-[14px] py-[9px] text-left font-normal"
                  >
                    <span className="text-[12px] font-medium text-ink-console">{group.name}</span>
                    <span className="ml-[6px] font-mono text-[11.5px] text-ink-muted">
                      {group.items.length}
                    </span>
                    <Link
                      href={`/dashboard/projects/${group.id}`}
                      className="ml-auto inline-flex items-center gap-[3px] text-[11px] text-ink-muted no-underline hover:text-ink"
                    >
                      Buka Project
                      <ArrowUpRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                    </Link>
                  </th>
                </tr>
                {group.items.map((service) => (
                  <tr key={service.id}>
                    <td>
                      <Link
                        href={`/dashboard/services/${service.id}`}
                        className="block text-[13px] font-medium text-ink-console no-underline hover:text-accent"
                      >
                        {service.name}
                      </Link>
                      <div className="mt-[3px] flex min-w-0 items-center gap-[6px] text-[11px] text-ink-muted">
                        <GitBranch className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                        <span className="font-mono">{service.branch}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate" title={service.repoUrl}>
                          {repoLabel(service)}
                        </span>
                      </div>
                    </td>
                    <td>{renderStatus(service.status)}</td>
                    <td>
                      <div className="mb-0 flex min-w-0 items-center gap-[6px]">
                        <a
                          href={service.url}
                          target="_blank"
                          rel="noreferrer"
                          className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[12px] text-ink-console no-underline hover:text-accent"
                          title={service.url}
                        >
                          {service.platformHostname}
                        </a>
                        {renderCopyButton(service)}
                      </div>
                    </td>
                    <td className="whitespace-nowrap font-mono text-[11.5px] tabular-nums text-ink-muted">
                      {service.cpuLimit} vCPU · {service.memoryLimitMb} MB
                    </td>
                    <td className="font-mono text-[11.5px]">:{service.containerPort}</td>
                    <td>
                      <div className="flex items-center justify-end gap-[6px]">
                        <a
                          href={service.url}
                          target="_blank"
                          rel="noreferrer"
                          className={`${secondaryButtonClass} services-row-btn`}
                          title="Kunjungi Service"
                        >
                          <span>Kunjungi</span>
                          <ExternalLink className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                        </a>
                        <Link
                          href={`/dashboard/services/${service.id}`}
                          className={`${secondaryButtonClass} services-row-btn services-row-btn-accent`}
                        >
                          <span>Kelola</span>
                          <ArrowUpRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </div>
  );
}
