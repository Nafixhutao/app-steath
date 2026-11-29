"use client";

import { useMemo } from "react";
import Link from "next/link";
import { RefreshCw, Clock } from "lucide-react";
import {
  DonutChart,
  DonutChartCenter,
  DonutChartLegend,
  DonutChartPlot,
  type DonutSegment,
} from "@/components/charts/donut-chart";
import { useActiveMember, useActiveOrganization } from "@/lib/auth-client";
import { useResource } from "@/lib/resource";
import { getOrganizationUsage, type ServiceUsageSummary } from "@/lib/usage-client";
import { formatDateTime } from "@/lib/format";

import { secondaryButtonClass } from "@/components/ui-classes";

export const usageTotalsClass = [
  "usage-totals flex flex-wrap items-center gap-y-[12px] py-[12px] px-0 mb-[24px] border-y",
  "border-[var(--color-border)] [&>div]:flex [&>div]:items-baseline [&>div]:gap-[8px]",
  "[&>div]:border-r [&>div]:border-[var(--color-border)] [&>div]:px-[20px]",
  "[&>div:first-child]:pl-0 [&>div:last-child]:border-r-0",
  "[@media(max-width:720px)]:[&>div]:px-[14px]",
  "[&_span]:text-[12px] [&_span]:text-ink-muted [&_strong]:text-[18px]",
  "[&_strong]:font-medium [&_strong]:tabular-nums [&_strong]:text-ink",
].join(" ");

export const usageCapacityPrimaryClass = [
  "usage-capacity-primary flex flex-col justify-center min-w-0 pr-[24px] border-r",
  "border-r-[var(--color-border)] [@media(max-width:860px)]:pr-0 [@media(max-width:860px)]:pb-[16px]",
  "[@media(max-width:860px)]:border-r-0 [@media(max-width:860px)]:border-b",
  "[@media(max-width:860px)]:border-b-[var(--color-border)] [&>p]:mt-[8px] [&>p]:mb-0",
  "[&>p]:mx-0 [&>p]:text-[12px] [&>p]:text-ink-muted",
].join(" ");

export const usageCapacityValueClass = [
  "usage-capacity-value flex items-baseline gap-[6px] mt-[4px] mb-[16px] mx-0",
  "[&_strong]:text-[28px] [&_strong]:font-medium [&_strong]:leading-none",
  "[&_strong]:text-ink [&_strong]:tabular-nums [&_span]:text-[13px]",
  "[&_span]:text-ink-muted [&_span]:tabular-nums",
].join(" ");

export const usagePolicyGridClass = [
  "usage-policy-grid grid gap-x-[24px] gap-y-[16px] p-[20px]",
  "grid-cols-[repeat(3,minmax(0,1fr))] [@media(max-width:860px)]:grid-cols-[repeat(2,minmax(0,1fr))]",
  "[@media(max-width:720px)]:grid-cols-1 [&>div]:flex [&>div]:flex-col [&>div]:gap-[4px]",
  "[&>div]:min-w-0 [&_span]:text-[12px] [&_span]:leading-[1.45] [&_span]:text-ink-muted",
  "[&_strong]:text-[15px] [&_strong]:font-medium [&_strong]:tabular-nums [&_strong]:text-ink",
].join(" ");

export const usageTableClass = [
  "usage-table w-full min-w-[640px] text-left [&_thead_th]:text-[12px] [&_thead_th]:font-normal",
  "[&_thead_th]:text-ink-muted [&_thead_th]:px-[16px] [&_thead_th]:py-[10px]",
  "[&_thead_th]:border-b [&_thead_th]:border-[var(--color-border)] [&_thead_th]:bg-[var(--color-surface)]",
  "[&_tbody_td]:px-[16px] [&_tbody_td]:py-[12px] [&_tbody_td]:border-b",
  "[&_tbody_td]:border-[var(--color-border)] [&_tbody_td]:text-[13px] [&_tbody_td]:align-middle",
  "[&_tbody_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
].join(" ");

export const usageSectionHeadClass = [
  "flex items-baseline justify-between gap-[12px] mb-[10px] [&_h2]:m-0 [&_h2]:text-[14px]",
  "[&_h2]:font-medium [&_h2]:text-ink [&_span]:text-[12px] [&_span]:text-ink-muted",
  "[&_span]:whitespace-nowrap",
].join(" ");

const SERVICE_STATUS_LABELS: Record<string, string> = {
  running: "Berjalan",
  deploying: "Sedang deploy",
  stopped: "Berhenti",
  failed: "Gagal",
  suspended: "Ditangguhkan",
  not_deployed: "Belum di-deploy",
};

const DATABASE_STATUS_LABELS: Record<string, string> = {
  provisioning: "Menyiapkan",
  running: "Berjalan",
  stopped: "Berhenti",
  failed: "Gagal",
};

function formatMb(mb: number): string {
  if (mb < 1024) return `${mb} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function calculatePercent(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.min(Math.round((used / limit) * 100), 100);
}

function quotaTone(used: number, limit: number): "is-healthy" | "is-pending" | "is-failed" {
  if (limit > 0 && used >= limit) return "is-failed";
  if (limit > 0 && used / limit >= 0.8) return "is-pending";
  return "is-healthy";
}

const TONE_TEXT = {
  "is-healthy": "text-ink-muted",
  "is-pending": "text-[var(--color-warning)]",
  "is-failed": "text-[var(--color-danger)]",
} as const;

const TONE_FILL = {
  "is-healthy": "bg-accent",
  "is-pending": "bg-[var(--color-warning)]",
  "is-failed": "bg-[var(--color-danger)]",
} as const;

function QuotaMeter({
  label,
  used,
  limit,
  description,
}: {
  label: string;
  used: number;
  limit: number;
  description?: string;
}) {
  const percent = calculatePercent(used, limit);
  const atLimit = limit > 0 && used >= limit;
  const nearLimit = limit > 0 && percent >= 80 && !atLimit;
  const tone = atLimit ? "is-failed" : nearLimit ? "is-pending" : "is-healthy";

  return (
    <div className="min-w-0">
      <div className="mb-[6px] flex items-baseline gap-[10px]">
        <span className="text-[12px] font-medium text-ink-console">{label}</span>
        <span className="usage-meter-numbers ml-auto text-[12px] tabular-nums text-ink-console [&_span]:text-ink-muted">
          {used} <span>/ {limit}</span>
        </span>
        <span
          className={`usage-meter-percent min-w-[36px] text-right text-[12px] tabular-nums ${TONE_TEXT[tone]}`}
        >
          {percent}%
        </span>
      </div>
      <div
        className="h-[3px] w-full overflow-hidden rounded-[2px] bg-[var(--color-surface-raised)]"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label} terpakai`}
      >
        <div
          className={`usage-progress-fill h-full rounded-[2px] ${TONE_FILL[tone]}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      {description ? (
        <p className="mt-[6px] mb-0 mx-0 text-[11px] text-ink-muted">{description}</p>
      ) : null}
    </div>
  );
}

export default function UsagePage() {
  const { data: organization } = useActiveOrganization();
  const { data: activeMember } = useActiveMember();
  const organizationId = organization?.id;
  // Better Auth stores multiple roles as a comma-separated string, so check the
  // parsed set rather than the raw value.
  const canSeeLimitDetail =
    activeMember?.role
      .split(",")
      .some((role) => role.trim() === "owner" || role.trim() === "admin") ?? false;

  const usage = useResource(() => getOrganizationUsage(), [organizationId], {
    enabled: Boolean(organizationId),
  });
  const usageData = usage.data;
  const loading = usage.loading;
  const error = usage.error;

  const maxServicesPerProject =
    usageData?.projects.reduce((max, project) => Math.max(max, project.serviceCount), 0) ?? 0;
  const maxDatabasesPerProject =
    usageData?.projects.reduce((max, project) => Math.max(max, project.databaseCount), 0) ?? 0;

  const quotaChecks = usageData
    ? [
        { used: usageData.counts.projects.used, limit: usageData.counts.projects.limit },
        { used: usageData.counts.services.used, limit: usageData.counts.services.limit },
        { used: maxServicesPerProject, limit: usageData.limits.servicesPerProject },
        { used: maxDatabasesPerProject, limit: usageData.limits.databasesPerProject },
      ]
    : [];
  const quotaAttention = quotaChecks.filter(
    (quota) => quota.limit > 0 && quota.used / quota.limit >= 0.8,
  ).length;
  const serviceQuotaTone = usageData
    ? quotaTone(usageData.counts.services.used, usageData.counts.services.limit)
    : "is-healthy";

  // Status shares come straight from the measured services, not a demo fixture.
  const statusSegments: DonutSegment[] = usageData
    ? [
        { id: "running", name: "Berjalan", color: "#3ecf8e", value: 0 },
        { id: "deploying", name: "Sedang deploy", color: "#d9a441", value: 0 },
        { id: "stopped", name: "Berhenti", color: "#8b918a", value: 0 },
        { id: "failed", name: "Gagal", color: "#ef5f6b", value: 0 },
        { id: "other", name: "Lainnya", color: "#5a615a", value: 0 },
      ].map((segment) => {
        const value = usageData.services.filter((service) => {
          if (segment.id === "other") {
            return !["running", "deploying", "stopped", "failed"].includes(service.status);
          }
          return service.status === segment.id;
        }).length;
        return { ...segment, value };
      })
    : [];

  const serviceGroups = useMemo(() => {
    const byProject = new Map<string, { name: string; items: ServiceUsageSummary[] }>();
    for (const service of usageData?.services ?? []) {
      const group = byProject.get(service.projectId) ?? { name: service.projectName, items: [] };
      group.items.push(service);
      byProject.set(service.projectId, group);
    }
    return Array.from(byProject, ([id, value]) => ({ id, ...value }));
  }, [usageData]);

  return (
    <div className="usage-page-container [@media(max-width:720px)]:pt-[20px] [@media(max-width:720px)]:pb-[48px] [@media(max-width:720px)]:px-[16px] pt-[24px] pb-[56px] px-[32px] max-w-[1280px] my-0 mx-auto w-full">
      <header className="mb-[20px] flex items-end justify-between flex-wrap gap-[16px]">
        <div className="min-w-0">
          <h1 className="text-[24px]! font-semibold! text-ink m-0 tracking-[-0.01em]!">
            Penggunaan &amp; Quota
          </h1>
          <p className="text-[13px] text-ink-muted mt-[4px] leading-[1.4]">
            Sumber daya terukur dan batas untuk {organization?.name ?? "Organization ini"}.
          </p>
        </div>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => void usage.refresh()}
          disabled={loading}
          aria-busy={loading}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span>Muat ulang</span>
        </button>
      </header>

      {usageData ? (
        <div className="usage-status-line inline-flex items-center gap-[8px] mb-[16px] text-[12px]">
          <span
            className={`h-[6px] w-[6px] rounded-[50%] ${
              quotaAttention ? "bg-[var(--color-warning)]" : "bg-accent"
            }`}
            aria-hidden="true"
          />
          <span className={quotaAttention ? "text-[var(--color-warning)]" : "text-ink-muted"}>
            {quotaAttention === 0
              ? "Semua Quota dalam batas"
              : `${quotaAttention} Quota hampir atau mencapai batas`}
          </span>
        </div>
      ) : null}

      {error ? (
        <div
          className="mb-[16px] py-[12px] px-[14px] border border-[rgba(239,95,107,0.3)] rounded-card bg-[rgba(239,95,107,0.07)] text-[var(--color-danger)] text-[13px]"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {loading && !usageData ? (
        <div className="py-[16px] px-0" role="status" aria-label="Memuat data Penggunaan">
          <div className="bg-[var(--color-surface-raised)] animate-pulse h-3 w-64 rounded mb-3" />
          <div className="bg-[var(--color-surface-raised)] animate-pulse h-7 w-48 rounded" />
        </div>
      ) : !usageData ? (
        <div className="py-[48px] px-[20px] text-center border border-dashed border-[var(--color-border)] rounded-card">
          <h2 className="text-[14px] font-medium text-ink mt-0 mb-[6px] mx-0">
            Quota tidak tersedia
          </h2>
          <p className="max-w-[460px] my-0 mx-auto text-[12px] leading-[1.5] text-ink-muted">
            Quota Organization tidak dapat dimuat. Muat ulang halaman untuk mencoba lagi.
          </p>
        </div>
      ) : (
        <>
          <section className={usageTotalsClass} aria-label="Total sumber daya terukur">
            <div>
              <span>CPU</span>
              <strong>{usageData.totals.cpu.toFixed(2)} vCPU</strong>
            </div>
            <div>
              <span>Memori</span>
              <strong>{formatMb(usageData.totals.memoryMb)}</strong>
            </div>
            <div>
              <span>Volume</span>
              <strong>{formatMb(usageData.totals.volumeMb)}</strong>
            </div>
            <div>
              <span>Database</span>
              <strong>{formatMb(usageData.totals.databaseMb)}</strong>
            </div>
          </section>

          <section className="mb-[24px]" aria-labelledby="quotas-section-heading">
            <div className={usageSectionHeadClass}>
              <h2 id="quotas-section-heading">Kapasitas &amp; Quota</h2>
              <span>Batas platform</span>
            </div>
            <div className="usage-capacity bg-[var(--color-surface)] grid gap-[16px] p-[20px] border border-[var(--color-border)] rounded-card grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] [@media(max-width:860px)]:grid-cols-1">
              <div className={usageCapacityPrimaryClass}>
                <span className="text-[12px] text-ink-muted">Service di Organization ini</span>
                <div className={usageCapacityValueClass}>
                  <strong>{usageData.counts.services.used}</strong>
                  <span>/ {usageData.counts.services.limit}</span>
                </div>
                <div
                  className="h-[3px] w-full overflow-hidden rounded-[2px] bg-[var(--color-surface-raised)]"
                  role="progressbar"
                  aria-valuenow={calculatePercent(
                    usageData.counts.services.used,
                    usageData.counts.services.limit,
                  )}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Pemakaian Quota Service"
                >
                  <div
                    className={`usage-progress-fill h-full rounded-[2px] ${TONE_FILL[serviceQuotaTone]}`}
                    style={{
                      width: `${calculatePercent(usageData.counts.services.used, usageData.counts.services.limit)}%`,
                    }}
                  />
                </div>
                <p>Service Docker yang berjalan di Organization ini.</p>
              </div>
              <div className="flex flex-col justify-center gap-[16px] min-w-0">
                <QuotaMeter
                  label="Project"
                  used={usageData.counts.projects.used}
                  limit={usageData.counts.projects.limit}
                  description="Ruang kerja Project terisolasi"
                />
                <QuotaMeter
                  label="Service di Project tersibuk"
                  used={maxServicesPerProject}
                  limit={usageData.limits.servicesPerProject}
                  description="Batas Service dalam satu Project"
                />
                <QuotaMeter
                  label="Database di Project tersibuk"
                  used={maxDatabasesPerProject}
                  limit={usageData.limits.databasesPerProject}
                  description="Batas Database dalam satu Project"
                />
              </div>
            </div>
          </section>

          <section className="mb-[24px]" aria-labelledby="projection-heading">
            <div className={usageSectionHeadClass}>
              <h2 id="projection-heading">Proyeksi pertumbuhan</h2>
              <span>{usageData.projection.windowDays} hari terakhir</span>
            </div>
            <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card overflow-hidden">
              <div className={usagePolicyGridClass}>
                <div>
                  <span>Service dibuat per minggu</span>
                  <strong>{usageData.projection.serviceGrowthPerWeek.toFixed(2)}</strong>
                  <span>
                    {usageData.projection.weeksToServiceLimit === null
                      ? "Tidak ada Service baru dalam periode ini, jadi belum ada perkiraan waktu pencapaian."
                      : `Dengan laju ini, Quota ${usageData.counts.services.limit} Service tercapai dalam sekitar ${usageData.projection.weeksToServiceLimit} minggu.`}
                  </span>
                </div>
                <div>
                  <span>Project dibuat per minggu</span>
                  <strong>{usageData.projection.projectGrowthPerWeek.toFixed(2)}</strong>
                  <span>
                    {usageData.projection.weeksToProjectLimit === null
                      ? "Tidak ada Project baru dalam periode ini, jadi belum ada perkiraan waktu pencapaian."
                      : `Dengan laju ini, Quota ${usageData.counts.projects.limit} Project tercapai dalam sekitar ${usageData.projection.weeksToProjectLimit} minggu.`}
                  </span>
                </div>
              </div>
              <div className="bg-[var(--color-console)] py-[12px] px-[20px] border-t border-[var(--color-border)] text-[12px] leading-[1.5] text-ink-muted">
                Proyeksi mengasumsikan laju pembuatan 30 hari terakhir tidak berubah. Menghapus
                sumber daya membuat perkiraan semakin jauh.
              </div>
            </div>
          </section>

          <section className="mb-[24px]" aria-labelledby="service-health-heading">
            <div className={usageSectionHeadClass}>
              <h2 id="service-health-heading">Status Service</h2>
              <span>{usageData.services.length} Service</span>
            </div>
            {statusSegments.some((segment) => segment.value > 0) ? (
              <div className="bg-[var(--color-surface)] py-[16px] px-[20px] border border-[var(--color-border)] rounded-card">
                <DonutChart
                  segments={statusSegments}
                  label="Distribusi status Service"
                  formatValue={(value) => `${value} Service`}
                >
                  <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,14rem)_1fr]">
                    <DonutChartPlot>
                      <DonutChartCenter totalLabel="Service" />
                    </DonutChartPlot>
                    <DonutChartLegend />
                  </div>
                </DonutChart>
              </div>
            ) : (
              <div className="py-[40px] px-[20px] text-center">
                <p className="text-[14px] font-medium text-ink mt-0 mb-[6px] mx-0">
                  Belum ada Service untuk diukur
                </p>
                <p className="max-w-[460px] my-0 mx-auto text-[12px] leading-[1.5] text-ink-muted">
                  Deploy Service dari sebuah Project. CPU, memori, penyimpanan, dan statusnya akan
                  muncul di sini secara otomatis.
                </p>
                <Link
                  href="/dashboard/projects"
                  className="text-accent hover:text-ink ml-[12px] text-[12px]"
                >
                  Buka Project
                </Link>
              </div>
            )}
          </section>

          <section className="mb-[24px]" aria-labelledby="projects-usage-heading">
            <div className={usageSectionHeadClass}>
              <h2 id="projects-usage-heading">Ringkasan Project</h2>
              <span>{usageData.projects.length} Project</span>
            </div>
            <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card overflow-hidden">
              {usageData.projects.map((project) => (
                <div
                  key={project.id}
                  className="usage-project-row [@media(max-width:720px)]:gap-[8px] grid items-center gap-[20px] py-[12px] px-[16px] border-b border-[var(--color-border)] last:border-b-0 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] [@media(max-width:720px)]:grid-cols-1 hover:bg-[rgba(255,255,255,0.02)]"
                >
                  <Link
                    href={`/dashboard/projects/${project.id}`}
                    className="text-[13px] font-medium text-ink transition-colors hover:text-accent"
                  >
                    {project.name}
                  </Link>
                  <div className="usage-project-metric min-w-0 [&>span]:block [&>span]:mb-[6px] [&>span]:text-[12px] [&>span]:tabular-nums [&>span]:text-ink-muted">
                    <span>
                      Service {project.serviceCount}/{project.serviceLimit}
                    </span>
                    <div
                      className="usage-mini-track h-[3px] rounded-[2px] overflow-hidden bg-[var(--color-surface-raised)]"
                      aria-hidden="true"
                    >
                      <div
                        className={`h-full rounded-[2px] ${
                          project.serviceLimit > 0 && project.serviceCount >= project.serviceLimit
                            ? "bg-[var(--color-danger)]"
                            : "bg-accent"
                        }`}
                        style={{
                          width: `${calculatePercent(project.serviceCount, project.serviceLimit)}%`,
                        }}
                      />
                    </div>
                  </div>
                  <div className="usage-project-metric min-w-0 [&>span]:block [&>span]:mb-[6px] [&>span]:text-[12px] [&>span]:tabular-nums [&>span]:text-ink-muted">
                    <span>
                      Database {project.databaseCount}/{project.databaseLimit}
                    </span>
                    <div
                      className="usage-mini-track h-[3px] rounded-[2px] overflow-hidden bg-[var(--color-surface-raised)]"
                      aria-hidden="true"
                    >
                      <div
                        className={`h-full rounded-[2px] ${
                          project.databaseLimit > 0 &&
                          project.databaseCount >= project.databaseLimit
                            ? "bg-[var(--color-danger)]"
                            : "bg-accent"
                        }`}
                        style={{
                          width: `${calculatePercent(project.databaseCount, project.databaseLimit)}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="mb-[24px]" aria-labelledby="services-usage-heading">
            <div className={usageSectionHeadClass}>
              <h2 id="services-usage-heading">Rincian sumber daya Service</h2>
              <span>{usageData.services.length} Service</span>
            </div>
            <p className="mt-[-4px] mb-[10px] mx-0 text-[12px] leading-[1.5] text-ink-muted">
              CPU, memori, dan disk terukur untuk tiap container yang di-deploy, dikelompokkan per
              Project.
            </p>
            <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card overflow-x-auto">
              {usageData.services.length === 0 ? (
                <div className="py-[40px] px-[20px] text-center">
                  <p className="text-[14px] font-medium text-ink mt-0 mb-[6px] mx-0">
                    Belum ada Service yang di-deploy
                  </p>
                  <p className="max-w-[460px] my-0 mx-auto text-[12px] leading-[1.5] text-ink-muted">
                    Deploy Service dari sebuah Project untuk mulai mengukur komputasi dan memori
                    container.
                  </p>
                </div>
              ) : (
                <table className={usageTableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Service</th>
                      <th scope="col">CPU</th>
                      <th scope="col">Memori</th>
                      <th scope="col">Volume</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  {serviceGroups.map((group) => (
                    <tbody key={group.id}>
                      <tr className="usage-group-row">
                        <th
                          colSpan={5}
                          scope="rowgroup"
                          className="px-[16px] py-[8px] bg-[var(--color-console)] border-b border-[var(--color-border)] font-normal text-left"
                        >
                          <span className="text-[12px] font-medium text-ink-console">
                            {group.name}
                          </span>
                          <span className="ml-[8px] text-[11px] tabular-nums text-ink-muted">
                            {group.items.length}
                          </span>
                          <Link
                            href={`/dashboard/projects/${group.id}`}
                            className="text-accent hover:text-ink ml-[12px] text-[12px]"
                          >
                            Buka Project
                          </Link>
                        </th>
                      </tr>
                      {group.items.map((service) => (
                        <tr key={service.id}>
                          <td>
                            <Link
                              href={`/dashboard/services/${service.id}`}
                              className="text-[13px] font-medium text-ink transition-colors hover:text-accent"
                            >
                              {service.name}
                            </Link>
                          </td>
                          <td className="usage-number text-[12px] tabular-nums text-ink-console [&_span]:text-ink-muted">
                            {service.cpuUsage.toFixed(2)}
                            {canSeeLimitDetail ? (
                              <span> / {service.cpuLimit} vCPU</span>
                            ) : (
                              <span> vCPU</span>
                            )}
                          </td>
                          <td className="usage-number text-[12px] [font-family:var(--font-console-mono)] tabular-nums text-ink-console [&_span]:text-ink-muted">
                            {formatMb(service.memoryUsageMb)}
                            {canSeeLimitDetail ? (
                              <span> / {formatMb(service.memoryLimitMb)}</span>
                            ) : null}
                          </td>
                          <td className="usage-number text-[12px] [font-family:var(--font-console-mono)] tabular-nums text-ink-console [&_span]:text-ink-muted">
                            {formatMb(service.volumeUsageMb)}
                            {canSeeLimitDetail ? (
                              <span> / {formatMb(service.volumeLimitMb)}</span>
                            ) : null}
                          </td>
                          <td>
                            <span className="usage-status-pill inline-flex items-center gap-[6px] text-[12px] text-ink-muted">
                              <span
                                className={`h-[6px] w-[6px] rounded-[50%] ${
                                  service.status === "running"
                                    ? "bg-accent"
                                    : service.status === "failed"
                                      ? "bg-[var(--color-danger)]"
                                      : service.status === "deploying"
                                        ? "bg-[var(--color-warning)]"
                                        : "bg-[#5a615a]"
                                }`}
                                aria-hidden="true"
                              />
                              <span>{SERVICE_STATUS_LABELS[service.status] ?? service.status}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>
              )}
            </div>
          </section>

          {usageData.databases.length > 0 ? (
            <section className="mb-[24px]" aria-labelledby="databases-usage-heading">
              <div className={usageSectionHeadClass}>
                <h2 id="databases-usage-heading">Penyimpanan Database</h2>
                <span>{usageData.databases.length} Database</span>
              </div>
              <p className="mt-[-4px] mb-[10px] mx-0 text-[12px] leading-[1.5] text-ink-muted">
                Penyimpanan terukur yang dipakai tiap Database di Organization ini.
              </p>
              <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card overflow-x-auto">
                <table className={usageTableClass}>
                  <thead>
                    <tr>
                      <th scope="col">Database</th>
                      <th scope="col">Project</th>
                      <th scope="col">Penyimpanan terukur</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usageData.databases.map((database) => (
                      <tr key={database.id}>
                        <td className="text-[13px] font-medium text-ink">
                          {database.engine === "mysql" ? "MySQL" : "PostgreSQL"} {database.version}
                        </td>
                        <td>
                          <Link
                            href={`/dashboard/projects/${database.projectId}`}
                            className="text-ink-muted hover:text-ink-console text-[12px]"
                          >
                            {database.projectName}
                          </Link>
                        </td>
                        <td className="usage-number text-[12px] [font-family:var(--font-console-mono)] tabular-nums text-ink-console [&_span]:text-ink-muted">
                          {formatMb(database.usageMb)}
                          {canSeeLimitDetail ? (
                            <span> / {formatMb(database.storageLimitMb)}</span>
                          ) : null}
                        </td>
                        <td>
                          <span className="usage-status-pill inline-flex items-center gap-[6px] text-[12px]">
                            <span
                              className={`h-[6px] w-[6px] rounded-[50%] ${
                                database.overQuota || database.status === "failed"
                                  ? "bg-[var(--color-danger)]"
                                  : database.status === "running"
                                    ? "bg-accent"
                                    : "bg-[#5a615a]"
                              }`}
                              aria-hidden="true"
                            />
                            <span
                              className={
                                database.overQuota ? "text-[var(--color-danger)]" : "text-ink-muted"
                              }
                            >
                              {database.overQuota
                                ? "Melebihi Quota"
                                : (DATABASE_STATUS_LABELS[database.status] ?? database.status)}
                            </span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {canSeeLimitDetail ? (
            <section className="mb-[24px]" aria-labelledby="limit-detail-heading">
              <div className={usageSectionHeadClass}>
                <h2 id="limit-detail-heading">Kebijakan alokasi platform</h2>
              </div>
              <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-card overflow-hidden">
                <div className={usagePolicyGridClass}>
                  <div>
                    <span>Batas CPU per Service</span>
                    <strong>{usageData.limits.cpuPerService} vCPU</strong>
                  </div>
                  <div>
                    <span>Batas memori per Service</span>
                    <strong>{formatMb(usageData.limits.memoryMbPerService)}</strong>
                  </div>
                  <div>
                    <span>Batas Volume per Service</span>
                    <strong>{formatMb(usageData.limits.volumeMbPerService)}</strong>
                  </div>
                  <div>
                    <span>Batas penyimpanan Database</span>
                    <strong>{formatMb(usageData.limits.databaseStorageMb)}</strong>
                  </div>
                  <div>
                    <span>Konkurensi build</span>
                    <strong>{usageData.limits.buildConcurrencyPerNode} job / node</strong>
                  </div>
                  <div>
                    <span>Retensi log</span>
                    <strong>{usageData.limits.logRetentionDays} hari</strong>
                  </div>
                </div>
                <div className="bg-[var(--color-console)] py-[12px] px-[20px] border-t border-[var(--color-border)] text-[12px] leading-[1.5] text-ink-muted">
                  Nilai di atas adalah batas platform yang berlaku untuk Organization ini.
                </div>
              </div>
            </section>
          ) : null}

          {usageData.capturedAt ? (
            <p className="flex items-center gap-[7px] mt-[4px] mb-[24px] mx-0 text-[12px] text-ink-muted">
              <Clock className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              Terakhir diukur {formatDateTime(usageData.capturedAt)}.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
