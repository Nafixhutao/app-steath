"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Database,
  Plus,
  Search,
  HardDrive,
  Layers,
  ArrowUpRight,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Copy,
  Check,
  X,
  Server,
  ShieldCheck,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { useActiveOrganization } from "@/lib/auth-client";
import { QUOTAS } from "@/lib/platform/quota-limits";
import { useResource } from "@/lib/resource";
import { useToast } from "@/components/toast-context";
import {
  databaseEngineLabel,
  databaseStatusLabel,
  listOrganizationDatabases,
  type DatabaseStatus,
  type OrganizationDatabaseSummary,
} from "@/lib/databases-client";

export const dbBannerClass = [
  "db-banner [@media(max-width:640px)]:flex-col flex flex-wrap items-center justify-between gap-[16px]",
  "mt-[20px] py-[12px] px-[16px] rounded-card border border-[rgba(217,164,65,0.28)]",
  "bg-[rgba(217,164,65,0.06)]",
].join(" ");

export const dbWarningButtonClass = [
  "inline-flex items-center justify-center gap-[8px] min-h-[34px] py-[6px] px-[12px]",
  "cursor-pointer font-medium no-underline whitespace-nowrap [@media(max-width:640px)]:w-full",
  "rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] text-ink-console",
  "[transition:background-color_120ms_ease,border-color_120ms_ease,color_120ms_ease]",
  "hover:border-[#3e443e] hover:bg-[var(--color-surface-raised)] hover:text-ink",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px]",
].join(" ");

export const dbChipClass = [
  "db-chip [@media(max-width:640px)]:shrink-0 inline-flex items-center gap-[7px]",
  "h-[34px] px-[12px] rounded-control border border-[var(--color-border)] bg-[var(--color-surface)]",
  "text-[12.5px] font-medium text-ink-muted cursor-pointer [transition:background-color_120ms_ease,border-color_120ms_ease,color_120ms_ease]",
  "hover:bg-[var(--color-surface-raised)] hover:text-ink-console",
  "aria-pressed:border-[var(--color-accent)] aria-pressed:bg-[var(--color-surface-raised)]",
  "aria-pressed:text-ink aria-pressed:[&_.db-chip-count]:text-accent",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px]",
].join(" ");

export const dbSearchInputClass = [
  "w-full h-[34px] py-0 pl-[34px] pr-[32px] rounded-control border border-[var(--color-border)]",
  "bg-[var(--color-surface)] text-ink-console text-[13px]",
  "[transition:border-color_150ms_ease] placeholder:text-ink-muted",
  "hover:border-[#3e443e] focus:border-[var(--color-accent)] focus:outline-none",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px]",
].join(" ");

export const dbTableClass = [
  "db-table [@media(max-width:640px)]:min-w-[620px] w-full min-w-[820px] text-left",
  "[&_th]:px-[14px] [&_th]:py-[10px] [&_th]:text-[12px] [&_th]:font-normal [&_th]:text-ink-muted",
  "[&_th]:border-b [&_th]:border-[var(--color-border)] [&_th]:bg-[var(--color-surface)]",
  "[&_th]:whitespace-nowrap [&_td]:px-[14px] [&_td]:py-[12px]",
  "[&_td]:border-b [&_td]:border-[var(--color-border)] [&_td]:text-[13px] [&_td]:align-middle",
  "[&_tbody_tr]:[transition:background-color_120ms_ease]",
  "[&_tbody_tr:hover]:bg-[rgba(255,255,255,0.02)] [&_tbody_tr:last-child>td]:border-b-0",
].join(" ");

export const dbManageLinkClass = [
  "inline-flex items-center justify-center gap-[6px] h-[30px] px-[10px] rounded-control",
  "border border-[var(--color-border)] bg-[var(--color-surface)] text-ink-console",
  "text-[12px] font-medium no-underline whitespace-nowrap",
  "[transition:background-color_120ms_ease,border-color_120ms_ease,color_120ms_ease]",
  "hover:border-[#3e443e] hover:bg-[var(--color-surface-raised)] hover:text-ink",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px]",
].join(" ");

export const dbResetButtonClass = [
  "inline-flex items-center justify-center gap-[8px] h-[34px] px-[12px] rounded-control",
  "border border-[var(--color-border)] bg-[var(--color-surface)] text-ink-console",
  "text-[13px] font-medium cursor-pointer whitespace-nowrap",
  "[transition:background-color_120ms_ease,border-color_120ms_ease]",
  "hover:border-[#3e443e] hover:bg-[var(--color-surface-raised)]",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px]",
].join(" ");

export const dbPrimaryButtonClass = [
  "supabase-btn-green inline-flex items-center justify-center gap-[8px]",
].join(" ");

export const dbFeatureItemClass = [
  "flex items-start gap-[12px] p-[16px] rounded-card bg-[var(--color-surface)] border border-[var(--color-border)]",
  "[&_h3]:m-0 [&_h3]:text-[13px] [&_h3]:font-medium [&_h3]:text-ink",
  "[&_p]:mt-[3px] [&_p]:mb-0 [&_p]:mx-0 [&_p]:text-[12px] [&_p]:text-ink-muted",
  "[&_p]:leading-[1.5]",
].join(" ");

const STATUS_FILTERS: Array<{ value: DatabaseStatus | "all"; label: string }> = [
  { value: "all", label: "Semua" },
  { value: "running", label: "Berjalan" },
  { value: "provisioning", label: "Menyiapkan" },
  { value: "stopped", label: "Berhenti" },
  { value: "failed", label: "Gagal" },
];

const STATUS_TONE: Record<DatabaseStatus, string> = {
  running: "text-accent",
  provisioning: "text-[var(--color-warning)]",
  stopped: "text-ink-muted",
  failed: "text-[var(--color-danger)]",
};

/** Disk fills turn amber at 80% and red at 95%, matching the warning banner. */
function diskPercent(database: OrganizationDatabaseSummary): number | null {
  if (database.usageMb === null || database.storageLimitMb <= 0) {
    return null;
  }

  return Math.min(100, Math.round((database.usageMb / database.storageLimitMb) * 100));
}

function diskFillClass(percent: number): string {
  if (percent >= 95) {
    return "bg-[var(--color-danger)]";
  }

  return percent >= 80 ? "bg-[var(--color-warning)]" : "bg-[var(--color-accent)]";
}

function usageLabel(database: OrganizationDatabaseSummary): string {
  if (database.usageMb === null) {
    return "Tidak tersedia";
  }

  return `${database.usageMb} MB`;
}

/**
 * The engines in use, e.g. `PostgreSQL 16` or `PostgreSQL 16 + MySQL 8`. The
 * card has room for one line, so more than two engines collapse to a count.
 */
function engineSummary(databases: OrganizationDatabaseSummary[]): string {
  const engines = new Map<string, string>();
  for (const database of databases) {
    engines.set(database.engine, databaseEngineLabel(database.engine, database.version));
  }
  if (engines.size === 0) {
    return "PostgreSQL 16 · MySQL 8";
  }
  if (engines.size > 2) {
    return `${engines.size} engine`;
  }

  return [...engines.values()].join(" + ");
}

export default function DatabasesPage() {
  const { toast } = useToast();
  const { data: organization } = useActiveOrganization();
  const organizationId = organization?.id;

  const databases = useResource(() => listOrganizationDatabases(), [organizationId], {
    enabled: Boolean(organizationId),
  });
  const databasesList: OrganizationDatabaseSummary[] = useMemo(
    () => databases.data ?? [],
    [databases.data],
  );

  const [statusFilter, setStatusFilter] = useState<DatabaseStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const byStatus = new Map<DatabaseStatus, number>();
    for (const database of databasesList) {
      byStatus.set(database.status, (byStatus.get(database.status) ?? 0) + 1);
    }

    return byStatus;
  }, [databasesList]);

  const totalUsedStorage = useMemo(() => {
    return databasesList.reduce((acc, curr) => acc + (curr.usageMb ?? 0), 0);
  }, [databasesList]);

  const totalAllocatedStorage = useMemo(() => {
    return databasesList.reduce((acc, curr) => acc + curr.storageLimitMb, 0);
  }, [databasesList]);

  const runningCount = counts.get("running") ?? 0;

  const visibleDatabases = useMemo(() => {
    const query = search.trim().toLowerCase();
    return databasesList.filter((database) => {
      if (statusFilter !== "all" && database.status !== statusFilter) {
        return false;
      }

      if (!query) {
        return true;
      }

      return [database.databaseName, database.projectName, database.username].some((value) =>
        value.toLowerCase().includes(query),
      );
    });
  }, [databasesList, statusFilter, search]);

  const fullDatabase = useMemo(
    () =>
      databasesList
        .map((database) => ({ database, percent: diskPercent(database) }))
        .find((entry) => entry.percent !== null && entry.percent >= 80),
    [databasesList],
  );

  function copyToClipboard(id: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedId(id);
        toast.success("Tersalin", text);
        setTimeout(() => setCopiedId(null), 2000);
      });
    }
  }

  return (
    <div className="dashboard-content mx-auto w-full max-w-[1200px]">
      {/* Header */}
      <header className="db-heading [@media(max-width:640px)]:flex-col [@media(max-width:640px)]:gap-[16px] flex items-start justify-between gap-[24px] flex-wrap pb-[20px] border-b border-b-[var(--color-border)]">
        <div className="flex-1 min-w-[280px]">
          <div className="flex items-center gap-[12px]">
            <div
              className="flex items-center justify-center w-[40px] h-[40px] rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)] text-ink-muted shrink-0"
              aria-hidden="true"
            >
              <Database className="w-[20px] h-[20px]" strokeWidth={1.5} />
            </div>
            <div>
              <div className="text-[11px] font-medium text-ink-muted mb-[2px]">
                Penyimpanan terkelola
              </div>
              <h1 className="text-[24px]! font-semibold! tracking-[-0.01em]!">Database</h1>
            </div>
          </div>
          <p className="mt-[8px] mb-0 mx-0 max-w-[620px] text-ink-muted text-[13.5px] leading-[1.55]">
            Instance PostgreSQL 16 atau MySQL 8 khusus dengan jaringan privat, isolasi koneksi, dan
            Backup harian otomatis.
          </p>
        </div>
        <div className="db-actions [@media(max-width:640px)]:flex-col flex items-center gap-[8px] flex-wrap">
          <span
            className="db-quota inline-flex items-center h-[34px] gap-[7px] py-0 px-[12px] border border-[var(--color-border)] rounded-control bg-[var(--color-surface)] text-ink-muted text-[11.5px] tabular-nums whitespace-nowrap"
            title="Batas per Project di Organization ini"
          >
            <Server
              className="w-[13px] h-[13px] text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>
              {databasesList.length} dari {QUOTAS.databasesPerProject} per Project
            </span>
          </span>
          <Link
            href="/dashboard/projects"
            className={`${dbPrimaryButtonClass} [@media(max-width:640px)]:w-full`}
          >
            <Plus className="w-[15px] h-[15px]" strokeWidth={1.5} aria-hidden="true" />
            <span>Database baru</span>
          </Link>
        </div>
      </header>

      {databases.error ? (
        <div
          className="dashboard-alert flex items-center gap-[8px] py-[10px] px-[12px] border border-[#8f3d48] rounded-card text-[13px] is-error"
          role="alert"
        >
          <AlertCircle
            className="w-[15px] h-[15px] shrink-0"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span>{databases.error}</span>
        </div>
      ) : null}

      {/* Warning banner for disk usage threshold */}
      {fullDatabase ? (
        <div className={dbBannerClass} role="region" aria-label="Peringatan penyimpanan">
          <div className="flex items-start gap-[10px] min-w-[240px] flex-1">
            <AlertTriangle
              className="w-[16px] h-[16px] text-[var(--color-warning)] shrink-0 mt-[2px]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <div className="flex flex-col gap-[2px]">
              <p className="m-0 text-ink-console text-[13px] leading-[1.45]">
                <strong className="font-medium">{fullDatabase.database.databaseName}</strong> telah
                memakai{" "}
                <span className="font-mono font-medium tabular-nums text-[var(--color-warning)]">
                  {fullDatabase.percent}%
                </span>{" "}
                dari alokasi disk {fullDatabase.database.storageLimitMb} MB.
              </p>
              <p className="m-0 text-ink-muted text-[12px] leading-[1.5]">
                Tambah kapasitas disk sebelum pemakaian mencapai 95% agar Database tidak otomatis
                terkunci menjadi hanya-baca.
              </p>
            </div>
          </div>
          <Link
            href={`/dashboard/projects/${fullDatabase.database.projectId}`}
            className={dbWarningButtonClass}
          >
            <span>Tambah penyimpanan</span>
            <ArrowUpRight className="w-[14px] h-[14px]" strokeWidth={1.5} aria-hidden="true" />
          </Link>
        </div>
      ) : null}

      {/* Overview Metric Cards */}
      <section
        className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-[12px] mt-[20px]"
        aria-label="Ringkasan Database"
      >
        <div className="py-[16px] px-[18px] rounded-card bg-[var(--color-surface)] border border-[var(--color-border)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-muted">Total Database</span>
            <Database
              className="w-[15px] h-[15px] text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </div>
          <div className="mt-[8px] text-[22px] font-medium text-ink tabular-nums tracking-[-0.01em]">
            {databasesList.length}
          </div>
          <div className="mt-[4px] text-[12px] text-ink-muted">
            {databasesList.length === 0 ? "Belum ada Database" : `${runningCount} aktif saat ini`}
          </div>
        </div>

        <div className="py-[16px] px-[18px] rounded-card bg-[var(--color-surface)] border border-[var(--color-border)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-muted">Engine dan kesehatan</span>
            <CheckCircle2
              className="w-[15px] h-[15px] text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </div>
          <div className="mt-[8px] truncate font-mono text-[14px] font-medium text-ink">
            {engineSummary(databasesList)}
          </div>
          <div className="mt-[4px] text-[12px] text-ink-muted">
            {databasesList.length > 0 && runningCount === databasesList.length
              ? "Semua instance beroperasi"
              : databasesList.length > 0
                ? `${runningCount} dari ${databasesList.length} beroperasi`
                : "Isolasi container privat"}
          </div>
        </div>

        <div className="py-[16px] px-[18px] rounded-card bg-[var(--color-surface)] border border-[var(--color-border)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-muted">Alokasi penyimpanan</span>
            <HardDrive
              className="w-[15px] h-[15px] text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </div>
          <div className="mt-[8px] font-mono text-[20px] font-medium text-ink tabular-nums tracking-[-0.01em]">
            {totalAllocatedStorage > 0 ? `${totalUsedStorage} MB` : "0 MB"}
          </div>
          <div className="mt-[4px] text-[12px] text-ink-muted">
            {totalAllocatedStorage > 0
              ? `dari total ${totalAllocatedStorage} MB`
              : "Kuota 1024 MB per Project"}
          </div>
        </div>
      </section>

      {/* Search and Filters toolbar (only when databases exist) */}
      {databasesList.length > 0 && (
        <div className="flex items-center justify-between gap-[12px] flex-wrap mt-[20px]">
          <div
            className="db-chip-group [@media(max-width:640px)]:overflow-x-auto [@media(max-width:640px)]:pb-[4px] flex items-center gap-[6px] flex-wrap"
            role="group"
            aria-label="Filter Database berdasarkan status"
          >
            {STATUS_FILTERS.map((filter) => {
              const count =
                filter.value === "all" ? databasesList.length : (counts.get(filter.value) ?? 0);

              return (
                <button
                  key={filter.value}
                  type="button"
                  className={dbChipClass}
                  aria-pressed={statusFilter === filter.value}
                  onClick={() => setStatusFilter(filter.value)}
                >
                  {filter.value !== "all" && (
                    <span
                      className={`w-[6px] h-[6px] rounded-[50%] shrink-0 bg-current ${STATUS_TONE[filter.value as DatabaseStatus]}`}
                      aria-hidden="true"
                    />
                  )}
                  <span>{filter.label}</span>
                  <span className="db-chip-count font-mono text-[11px] tabular-nums py-[1px] px-[6px] rounded-control-sm bg-[var(--color-surface-raised)] text-ink-muted">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="db-search [@media(max-width:640px)]:max-w-[100%] [@media(max-width:640px)]:w-full relative flex-1 min-w-[240px] max-w-[320px]">
            <label htmlFor="db-search-input" className="sr-only">
              Cari Database berdasarkan nama, Project, atau pengguna
            </label>
            <Search
              className="absolute left-[11px] top-1/2 w-[15px] h-[15px] -translate-y-1/2 text-ink-muted pointer-events-none"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="search"
              id="db-search-input"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari Database, Project, atau pengguna…"
              autoComplete="off"
              className={dbSearchInputClass}
            />
            {search ? (
              <button
                type="button"
                className="absolute right-[6px] top-1/2 -translate-y-1/2 flex items-center justify-center w-[24px] h-[24px] border-0 rounded-control-sm bg-transparent text-ink-muted cursor-pointer [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--color-surface-raised)] hover:text-ink-console"
                onClick={() => setSearch("")}
                aria-label="Hapus pencarian"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {databases.loading ? (
        <div className="db-table-container [-webkit-overflow-scrolling:touch] mt-[16px] border border-[var(--color-border)] rounded-card bg-[var(--color-surface)] overflow-x-auto">
          <div
            className="flex flex-col items-center justify-center gap-[10px] py-[56px] px-[20px] text-ink-muted text-[13px]"
            role="status"
          >
            <RefreshCw
              className="w-[20px] h-[20px] text-ink-muted animate-[db-spin_1s_linear_infinite]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p className="m-0">Memuat Database di Organization ini…</p>
          </div>
        </div>
      ) : databasesList.length === 0 ? (
        /* Empty State: No databases created in organization */
        <div className="db-empty-hero mt-[20px] py-[56px] px-[24px] border border-dashed border-[var(--color-border)] rounded-card text-center">
          <div className="flex justify-center mb-[16px]" aria-hidden="true">
            <div className="flex items-center justify-center w-[56px] h-[56px] rounded-panel bg-[var(--color-surface-raised)] border border-[var(--color-border)] text-ink-muted">
              <Database className="w-[26px] h-[26px]" strokeWidth={1.5} />
            </div>
          </div>
          <h2 className="m-0 text-[16px] font-medium text-ink">Belum ada Database</h2>
          <p className="max-w-[520px] mt-[8px] mb-[20px] mx-auto text-ink-muted text-[13px] leading-[1.6]">
            Setiap Project di Stealth Hosting dapat memiliki Database PostgreSQL 16 atau MySQL 8
            sendiri. Database berjalan di jaringan container privat dengan penyimpanan persisten dan
            Backup terjadwal.
          </p>

          <Link href="/dashboard/projects" className={`${dbPrimaryButtonClass} mx-auto`}>
            <Plus className="w-[15px] h-[15px]" strokeWidth={1.5} aria-hidden="true" />
            <span>Buka Project</span>
          </Link>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-[12px] max-w-[820px] mt-[40px] mb-0 mx-auto text-left">
            <div className={dbFeatureItemClass}>
              <div className="flex items-center justify-center w-[30px] h-[30px] rounded-control-sm bg-[var(--color-surface-raised)] shrink-0">
                <ShieldCheck
                  className="w-[15px] h-[15px] text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </div>
              <div>
                <h3>Privat secara default</h3>
                <p>Tidak terbuka ke internet publik kecuali proxy diaktifkan secara eksplisit.</p>
              </div>
            </div>
            <div className={dbFeatureItemClass}>
              <div className="flex items-center justify-center w-[30px] h-[30px] rounded-control-sm bg-[var(--color-surface-raised)] shrink-0">
                <HardDrive
                  className="w-[15px] h-[15px] text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </div>
              <div>
                <h3>Penyimpanan 1024 MB</h3>
                <p>Volume NVMe berperforma tinggi yang terikat langsung ke Project Anda.</p>
              </div>
            </div>
            <div className={dbFeatureItemClass}>
              <div className="flex items-center justify-center w-[30px] h-[30px] rounded-control-sm bg-[var(--color-surface-raised)] shrink-0">
                <RefreshCw
                  className="w-[15px] h-[15px] text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </div>
              <div>
                <h3>Backup otomatis</h3>
                <p>Backup harian terjadwal dengan pemulihan ke titik waktu tertentu.</p>
              </div>
            </div>
          </div>
        </div>
      ) : visibleDatabases.length === 0 ? (
        /* Empty State: Search or filter has no matching records */
        <div className="db-empty-box mt-[16px] py-[48px] px-[20px] border border-dashed border-[var(--color-border)] rounded-card bg-[var(--color-surface)] text-center">
          <div
            className="flex items-center justify-center w-[40px] h-[40px] mt-0 mb-[12px] mx-auto rounded-control bg-[var(--color-surface-raised)] text-ink-muted"
            aria-hidden="true"
          >
            <SlidersHorizontal className="w-5 h-5" strokeWidth={1.5} />
          </div>
          <h2 className="m-0 text-ink text-[15px] font-medium">Tidak ada Database yang cocok</h2>
          <p className="max-w-[400px] mt-[6px] mb-[16px] mx-auto text-ink-muted text-[13px] leading-[1.5]">
            Tidak ada Database yang cocok dengan pencarian &ldquo;{search}&rdquo; atau filter status
            yang dipilih.
          </p>
          <button
            type="button"
            className={dbResetButtonClass}
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
            }}
          >
            <span>Reset filter</span>
          </button>
        </div>
      ) : (
        /* Databases Table */
        <div className="db-table-container [-webkit-overflow-scrolling:touch] mt-[16px] border border-[var(--color-border)] rounded-card bg-[var(--color-surface)] overflow-x-auto">
          <table className={dbTableClass}>
            <thead>
              <tr>
                <th scope="col">Database dan pengguna</th>
                <th scope="col">Project</th>
                <th scope="col">Status</th>
                <th scope="col">Engine</th>
                <th scope="col">Penggunaan disk</th>
                <th scope="col" className="text-right">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleDatabases.map((database) => {
                const percent = diskPercent(database);
                const copyText = `${database.username}@${database.databaseName}`;
                const isCopied = copiedId === database.id;

                return (
                  <tr key={database.id}>
                    <td>
                      <div className="flex items-center gap-[10px]">
                        <div
                          className="flex items-center justify-center w-[32px] h-[32px] rounded-control bg-[var(--color-surface-raised)] border border-[var(--color-border)] text-ink-muted shrink-0"
                          aria-hidden="true"
                        >
                          <Database className="w-[15px] h-[15px]" strokeWidth={1.5} />
                        </div>
                        <div className="flex flex-col">
                          <span className="font-mono font-medium text-[13.5px] text-ink">
                            {database.databaseName}
                          </span>
                          <div className="inline-flex items-center gap-[6px] mt-[3px] py-[2px] px-[6px] bg-[var(--color-console)] border border-[var(--color-border)] rounded-control-sm font-mono text-[11px] text-ink-muted">
                            <span className="truncate max-w-[200px]">{copyText}</span>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center p-[1px] border-0 bg-transparent text-ink-muted cursor-pointer [transition:color_120ms_ease] hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-2"
                              onClick={() => copyToClipboard(database.id, copyText)}
                              title="Salin username dan nama Database"
                              aria-label={`Salin kredensial untuk ${database.databaseName}`}
                            >
                              {isCopied ? (
                                <Check
                                  className="w-[12px] h-[12px] text-accent"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                              ) : (
                                <Copy
                                  className="w-[12px] h-[12px]"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </td>

                    <td>
                      <Link
                        href={`/dashboard/projects/${database.projectId}`}
                        className="text-ink-console hover:text-accent inline-flex items-center gap-[6px] no-underline font-medium [transition:color_120ms_ease] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px]"
                      >
                        <Layers
                          className="w-[13px] h-[13px] text-ink-muted"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span>{database.projectName}</span>
                      </Link>
                    </td>

                    <td>
                      <span
                        className={`inline-flex items-center gap-[6px] text-[12px] font-medium whitespace-nowrap ${STATUS_TONE[database.status]}`}
                      >
                        <span
                          className="w-[6px] h-[6px] rounded-[50%] shrink-0 bg-current"
                          aria-hidden="true"
                        />
                        <span>{databaseStatusLabel(database.status)}</span>
                      </span>
                    </td>

                    <td>
                      <span className="inline-flex py-[2px] px-[6px] rounded-control-sm bg-[var(--color-surface-raised)] border border-[var(--color-border)] font-mono text-[11.5px] text-ink-console whitespace-nowrap">
                        {databaseEngineLabel(database.engine, database.version)}
                      </span>
                    </td>

                    <td>
                      <div className="min-w-[170px]">
                        <div className="flex justify-between gap-[8px] mb-[5px] font-mono text-[11.5px] tabular-nums">
                          <span className="text-ink font-medium">{usageLabel(database)}</span>
                          <span className="text-ink-muted">dari {database.storageLimitMb} MB</span>
                        </div>
                        {percent === null ? null : (
                          <div
                            className="w-full h-[6px] rounded-control bg-[var(--color-surface-raised)] overflow-hidden"
                            role="progressbar"
                            aria-label={`Penggunaan disk untuk ${database.databaseName}`}
                            aria-valuenow={percent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <div
                              className={`h-full rounded-control [transition:width_200ms_ease] ${diskFillClass(percent)}`}
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        )}
                        {percent !== null && (
                          <div className="mt-[4px] text-[11px] text-ink-muted text-right">
                            <span className="font-mono tabular-nums">{percent}% terpakai</span>
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="text-right">
                      <Link
                        href={`/dashboard/projects/${database.projectId}`}
                        className={dbManageLinkClass}
                        title={`Kelola ${database.databaseName} di ${database.projectName}`}
                      >
                        <span>Kelola</span>
                        <ArrowUpRight
                          className="w-[13px] h-[13px] text-ink-muted"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
