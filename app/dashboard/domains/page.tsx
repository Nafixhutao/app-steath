"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Globe,
  Plus,
  Search,
  X,
  ExternalLink,
  ShieldCheck,
  RotateCw,
  RefreshCw,
  Copy,
  Check,
  Trash2,
  Layers,
  Server,
  FileText,
  Info,
  ChevronDown,
  Loader2,
} from "lucide-react";
import { useActiveMember, useActiveOrganization } from "@/lib/auth-client";
import { useResource, getError } from "@/lib/resource";
import {
  listOrganizationCustomDomains,
  addServiceCustomDomain,
  verifyServiceCustomDomain,
  deleteServiceCustomDomain,
  type OrganizationCustomDomainSummary,
} from "@/lib/custom-domains-client";
import { listOrganizationServices, serviceStatusLabel } from "@/lib/services-client";
import { formatDateTime } from "@/lib/format";
import { useToast } from "@/components/toast-context";
import { copyToClipboard } from "@/lib/clipboard";
import { ModalDialog } from "@/components/supabase-modal";

import {
  compactSecondaryButtonClass,
  dangerButtonClass,
  filterSelectClass,
  modalCloseClass,
  secondaryButtonClass,
} from "@/components/ui-classes";

export const domainsTableClass = [
  "domains-table w-full text-left [@media(max-width:720px)]:min-w-[760px] [&_th]:px-[16px] [&_th]:py-[10px] [&_th]:text-[12px]",
  "[&_th]:font-normal [&_th]:text-ink-muted [&_th]:border-b [&_th]:border-[var(--color-border)]",
  "[&_th]:bg-[var(--color-surface)] [&_td]:px-[16px] [&_td]:py-[12px] [&_td]:border-b",
  "[&_td]:border-[var(--color-border)] [&_td]:text-[13px] [&_td]:text-ink-console",
  "[&_td]:align-middle [&_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
  "[&_tr:last-child>td]:border-b-0",
].join(" ");

export const dnsRecordTagClass = [
  "inline-flex h-[20px] items-center rounded-control-sm border border-[var(--color-border)]",
  "bg-[var(--color-surface-raised)] px-[6px] font-mono text-[10.5px] leading-none text-ink-muted",
].join(" ");

/** Protocol statuses keep their literal value; only the dot carries the tone. */
function statusTone(status: string): string {
  if (status === "active" || status === "running" || status === "issued") return "text-accent";
  if (status === "failed") return "text-[var(--color-danger)]";
  if (status === "pending" || status === "deploying" || status === "suspended") {
    return "text-[var(--color-warning)]";
  }
  return "text-ink-muted";
}

export default function DomainsPage() {
  const { toast } = useToast();
  const { data: organization } = useActiveOrganization();
  const { data: activeMember } = useActiveMember();
  const organizationId = organization?.id;
  // Better Auth stores multiple roles as a comma-separated string, so check the
  // parsed set rather than the raw value.
  const canManage =
    activeMember?.role
      .split(",")
      .some((role) => role.trim() === "owner" || role.trim() === "admin") ?? false;

  const [activeTab, setActiveTab] = useState<"custom" | "platform" | "guide">("custom");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  // Modals state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [newHostname, setNewHostname] = useState("");
  const [busyAdd, setBusyAdd] = useState(false);
  const [addError, setAddError] = useState("");

  const [instructionsDomain, setInstructionsDomain] =
    useState<OrganizationCustomDomainSummary | null>(null);
  const [deletingDomain, setDeletingDomain] = useState<OrganizationCustomDomainSummary | null>(
    null,
  );
  const [busyDelete, setBusyDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Load custom domains
  const customDomainsResource = useResource(
    () => listOrganizationCustomDomains(),
    [organizationId],
    { enabled: Boolean(organizationId) },
  );
  const customDomains = useMemo(
    () => customDomainsResource.data ?? [],
    [customDomainsResource.data],
  );

  // Load services for platform subdomains and add modal
  const servicesResource = useResource(() => listOrganizationServices(), [organizationId], {
    enabled: Boolean(organizationId),
  });
  const services = useMemo(() => servicesResource.data ?? [], [servicesResource.data]);

  const loading = customDomainsResource.loading || servicesResource.loading;

  // Filter available services for adding domain (only services without custom domain)
  const availableServices = useMemo(() => {
    const usedServiceIds = new Set(customDomains.map((d) => d.serviceId));
    return services.filter((s) => !usedServiceIds.has(s.id));
  }, [services, customDomains]);

  // Filter custom domains
  const filteredDomains = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customDomains.filter((d) => {
      if (statusFilter !== "all" && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.hostname.toLowerCase().includes(q) ||
        d.serviceName.toLowerCase().includes(q) ||
        d.projectName.toLowerCase().includes(q)
      );
    });
  }, [customDomains, search, statusFilter]);

  // Counts
  const activeCount = useMemo(
    () => customDomains.filter((d) => d.status === "active").length,
    [customDomains],
  );
  const pendingCount = useMemo(
    () => customDomains.filter((d) => d.status === "pending").length,
    [customDomains],
  );

  async function copyText(text: string, key: string, label: string) {
    if (!(await copyToClipboard(text))) {
      toast.error("Gagal menyalin", "Akses clipboard tidak tersedia.");
      return;
    }
    setCopiedKey(key);
    toast.success("Tersalin", `${label}: ${text}`);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  }

  async function handleRefresh() {
    await Promise.all([customDomainsResource.refresh(), servicesResource.refresh()]);
  }

  async function handleAddDomain(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedServiceId || !newHostname.trim()) return;

    setBusyAdd(true);
    setAddError("");
    try {
      const created = await addServiceCustomDomain(selectedServiceId, newHostname.trim());
      setAddModalOpen(false);
      setNewHostname("");
      setSelectedServiceId("");
      toast.success("Domain ditambahkan", `Record DNS untuk ${created.hostname} sudah dibuat.`);
      await customDomainsResource.refresh();
      // Auto open instructions modal for newly added domain
      const updated = await listOrganizationCustomDomains();
      const match = updated.find((d) => d.id === created.id);
      if (match) {
        setInstructionsDomain(match);
      }
    } catch (err) {
      setAddError(getError(err));
    } finally {
      setBusyAdd(false);
    }
  }

  async function handleVerify(domain: OrganizationCustomDomainSummary) {
    setVerifyingId(domain.id);
    try {
      const result = await verifyServiceCustomDomain(domain.serviceId);
      await customDomainsResource.refresh();
      if (result.status === "active") {
        toast.success(
          "Domain terverifikasi",
          `${domain.hostname} aktif dengan sertifikat TLS yang sudah terbit.`,
        );
        if (instructionsDomain?.id === domain.id) {
          setInstructionsDomain({ ...domain, ...result });
        }
      } else {
        toast.error(
          "Verifikasi tertunda",
          result.lastError || "Record DNS belum terbaca oleh resolver.",
        );
      }
    } catch (err) {
      toast.error("Verifikasi gagal", getError(err));
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleDeleteDomain() {
    if (!deletingDomain) return;
    setBusyDelete(true);
    setDeleteError("");
    try {
      await deleteServiceCustomDomain(deletingDomain.serviceId);
      toast.success("Domain dihapus", `${deletingDomain.hostname} sudah diputus.`);
      setDeletingDomain(null);
      await customDomainsResource.refresh();
    } catch (err) {
      setDeleteError(getError(err));
    } finally {
      setBusyDelete(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] px-[32px] pb-[64px] pt-[32px] [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:pb-[48px] [@media(max-width:720px)]:pt-[24px]">
      <header className="mb-[20px] flex flex-wrap items-end justify-between gap-[16px]">
        <div className="min-w-0">
          <h1 className="m-0 text-[24px]! font-semibold! tracking-[-0.01em]! text-ink">Domain</h1>
          <p className="mt-[4px] text-[13px] leading-[1.4] text-ink-muted">
            Domain kustom, sertifikat TLS, dan subdomain platform untuk{" "}
            {organization?.name ?? "Organization ini"}.
          </p>
        </div>

        <div className="flex items-center gap-[8px]">
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => void handleRefresh()}
            disabled={loading}
            title="Muat ulang Domain dan status routing"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>Muat ulang</span>
          </button>

          {canManage && (
            <button
              type="button"
              className="supabase-btn-green"
              onClick={() => {
                setAddError("");
                if (availableServices.length > 0) {
                  setSelectedServiceId(availableServices[0].id);
                }
                setAddModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Tambah Domain</span>
            </button>
          )}
        </div>
      </header>

      {/* Global Alerts */}
      {customDomainsResource.error ? (
        <div
          className="dashboard-alert is-error my-[16px]! rounded-card border px-[14px] py-[12px] text-[13px]"
          role="alert"
        >
          {customDomainsResource.error}
        </div>
      ) : null}

      {/* Overview */}
      <section
        className="mb-[24px] flex flex-wrap items-center gap-x-[24px] gap-y-[10px] border-y border-[var(--color-border)] py-[12px]"
        aria-label="Ringkasan Domain"
      >
        <div className="flex items-baseline gap-[8px] text-[12px] text-ink-muted">
          <strong className="text-[18px] font-medium tabular-nums text-ink">
            {customDomains.length}
          </strong>
          <span>Domain kustom</span>
        </div>
        <div className="flex items-baseline gap-[8px] text-[12px] text-ink-muted">
          <strong className="text-[18px] font-medium tabular-nums text-ink">{activeCount}</strong>
          <span className="inline-flex items-center gap-[6px]">
            <span className="h-[6px] w-[6px] rounded-full bg-accent" aria-hidden="true" />
            aktif
          </span>
        </div>
        <div className="flex items-baseline gap-[8px] text-[12px] text-ink-muted">
          <strong className="text-[18px] font-medium tabular-nums text-ink">{pendingCount}</strong>
          <span className="inline-flex items-center gap-[6px]">
            <span
              className="h-[6px] w-[6px] rounded-full bg-[var(--color-warning)]"
              aria-hidden="true"
            />
            menunggu
          </span>
        </div>
        <div className="flex items-baseline gap-[8px] text-[12px] text-ink-muted">
          <strong className="text-[18px] font-medium tabular-nums text-ink">
            {services.length}
          </strong>
          <span>subdomain platform</span>
        </div>
      </section>

      {/* Tabs Navigation */}
      <div className="mb-[16px] flex items-center gap-[4px] overflow-x-auto border-b border-[var(--color-border)]">
        <button
          type="button"
          className={`inline-flex cursor-pointer items-center whitespace-nowrap border-b-2 bg-transparent px-[12px] py-[10px] [transition:color_120ms_ease,border-color_120ms_ease] ${activeTab === "custom" ? "border-[var(--color-accent)] text-ink" : "border-transparent text-ink-muted hover:text-ink-console"}`}
          onClick={() => setActiveTab("custom")}
        >
          <span className="text-[13px] font-medium">Domain kustom</span>
          <span className="ml-[6px] text-[12px] tabular-nums text-ink-muted">
            {customDomains.length}
          </span>
        </button>

        <button
          type="button"
          className={`inline-flex cursor-pointer items-center whitespace-nowrap border-b-2 bg-transparent px-[12px] py-[10px] [transition:color_120ms_ease,border-color_120ms_ease] ${activeTab === "platform" ? "border-[var(--color-accent)] text-ink" : "border-transparent text-ink-muted hover:text-ink-console"}`}
          onClick={() => setActiveTab("platform")}
        >
          <span className="text-[13px] font-medium">Subdomain platform</span>
          <span className="ml-[6px] text-[12px] tabular-nums text-ink-muted">
            {services.length}
          </span>
        </button>

        <button
          type="button"
          className={`inline-flex cursor-pointer items-center whitespace-nowrap border-b-2 bg-transparent px-[12px] py-[10px] [transition:color_120ms_ease,border-color_120ms_ease] ${activeTab === "guide" ? "border-[var(--color-accent)] text-ink" : "border-transparent text-ink-muted hover:text-ink-console"}`}
          onClick={() => setActiveTab("guide")}
        >
          <span className="text-[13px] font-medium">Panduan DNS</span>
        </button>
      </div>

      {/* TAB 1: Custom Domains */}
      {activeTab === "custom" && (
        <section aria-labelledby="custom-domains-heading">
          {/* Toolbar */}
          <div className="mb-[12px] flex flex-wrap items-center justify-between gap-[12px]">
            <div className="relative w-full max-w-[340px]">
              <Search
                className="pointer-events-none absolute left-[12px] top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-ink-muted"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <input
                type="search"
                placeholder="Cari hostname, Service, atau Project"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] py-0 pl-[36px] pr-[32px] text-[13px]! text-ink-console outline-none transition-colors focus:border-[var(--color-accent)]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-[10px] top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center border-0 bg-transparent p-[2px] text-ink-muted hover:text-ink-console"
                  aria-label="Hapus pencarian"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-[8px]">
              <div className="relative flex items-center">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className={filterSelectClass}
                  aria-label="Filter status Domain"
                >
                  <option value="all">Semua status</option>
                  <option value="active">Aktif (terverifikasi)</option>
                  <option value="pending">Menunggu DNS</option>
                  <option value="failed">Verifikasi gagal</option>
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-[8px] h-[14px] w-[14px] text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </div>

              <span className="whitespace-nowrap text-[12px] tabular-nums text-ink-muted">
                {filteredDomains.length} Domain
              </span>
            </div>
          </div>

          {/* Table Card */}
          <div className="overflow-x-auto rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
            {loading && customDomains.length === 0 ? (
              <div className="space-y-4 p-[20px]" aria-label="Memuat Domain">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="flex items-center gap-3">
                    <div className="h-4 w-48 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                    <div className="h-3 w-32 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                    <div className="ml-auto h-3 w-20 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                  </div>
                ))}
              </div>
            ) : filteredDomains.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-[20px] py-[56px] text-center">
                <Globe
                  className="mb-[12px] h-7 w-7 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h3 className="m-0 text-[15px] font-medium text-ink">
                  {search ? "Tidak ada Domain yang cocok" : "Belum ada Domain kustom"}
                </h3>
                <p className="mb-[20px] mt-[6px] max-w-md text-[13px] leading-[1.5] text-ink-muted">
                  {search
                    ? `Tidak ada Domain yang cocok dengan "${search}". Coba hapus pencarian.`
                    : "Hubungkan hostname milik Anda (mis. app.perusahaan.com) ke Service mana pun di Organization ini dengan sertifikat TLS otomatis."}
                </p>
                {canManage && (
                  <button
                    type="button"
                    className="supabase-btn-green"
                    onClick={() => {
                      setAddError("");
                      if (availableServices.length > 0) {
                        setSelectedServiceId(availableServices[0].id);
                      }
                      setAddModalOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    <span>Tambah Domain</span>
                  </button>
                )}
              </div>
            ) : (
              <table className={domainsTableClass}>
                <thead>
                  <tr>
                    <th scope="col">Domain</th>
                    <th scope="col">Service</th>
                    <th scope="col">Project</th>
                    <th scope="col">Status DNS</th>
                    <th scope="col">Sertifikat</th>
                    <th scope="col">Terverifikasi</th>
                    <th scope="col" className="text-right">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDomains.map((dom) => {
                    const isVerifying = verifyingId === dom.id;
                    const isActive = dom.status === "active";
                    const isCertIssued = dom.certificateStatus === "issued";

                    return (
                      <tr key={dom.id}>
                        <td>
                          <div className="flex items-center gap-[8px]">
                            <span className="font-mono text-[12.5px] font-medium text-ink">
                              {dom.hostname}
                            </span>
                            {isActive && (
                              <a
                                href={`https://${dom.hostname}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-ink-muted transition-colors hover:text-accent"
                                title="Buka Domain di tab baru"
                              >
                                <ExternalLink
                                  className="h-3 w-3"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                              </a>
                            )}
                          </div>
                          <span className="mt-[2px] block text-[11.5px] text-ink-muted">
                            Ditambahkan {formatDateTime(dom.createdAt)}
                          </span>
                        </td>

                        <td>
                          <Link
                            href={`/dashboard/services/${dom.serviceId}`}
                            className="inline-flex items-center gap-[4px] text-[13px] text-ink-console no-underline transition-colors hover:text-accent"
                          >
                            <span>{dom.serviceName}</span>
                            <ExternalLink
                              className="h-2.5 w-2.5 text-ink-muted"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          </Link>
                        </td>

                        <td>
                          <Link
                            href={`/dashboard/projects/${dom.projectId}`}
                            className="inline-flex items-center gap-[6px] text-[13px] text-ink-muted no-underline transition-colors hover:text-ink-console"
                          >
                            <Layers
                              className="h-3.5 w-3.5 text-ink-muted"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                            <span>{dom.projectName}</span>
                          </Link>
                        </td>

                        <td>
                          <span
                            className={`inline-flex items-center gap-[6px] text-[12px] ${statusTone(dom.status)}`}
                          >
                            <span
                              className="h-[6px] w-[6px] rounded-full bg-current"
                              aria-hidden="true"
                            />
                            <span>{dom.status}</span>
                          </span>
                          {dom.lastError ? (
                            <p
                              className="mt-[4px] max-w-[220px] truncate text-[11.5px] text-[var(--color-danger)]"
                              title={dom.lastError}
                            >
                              {dom.lastError}
                            </p>
                          ) : null}
                        </td>

                        <td>
                          <span
                            className={`inline-flex items-center gap-[6px] text-[12px] ${statusTone(dom.certificateStatus)}`}
                          >
                            <span
                              className="h-[6px] w-[6px] rounded-full bg-current"
                              aria-hidden="true"
                            />
                            <span>
                              {isCertIssued
                                ? "TLS terbit"
                                : dom.certificateStatus === "failed"
                                  ? "TLS gagal"
                                  : "TLS menunggu"}
                            </span>
                          </span>
                        </td>

                        <td className="font-mono text-[11.5px]! text-ink-muted!">
                          {dom.verifiedAt ? formatDateTime(dom.verifiedAt) : "-"}
                        </td>

                        <td className="text-right">
                          <div className="flex items-center justify-end gap-[6px]">
                            {!isActive && canManage && (
                              <button
                                type="button"
                                className={compactSecondaryButtonClass}
                                onClick={() => void handleVerify(dom)}
                                disabled={isVerifying}
                                title="Periksa propagasi DNS dan arahkan Domain"
                              >
                                <RotateCw
                                  className={`h-3 w-3 ${isVerifying ? "animate-spin" : ""}`}
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                                <span>{isVerifying ? "Memeriksa" : "Verifikasi"}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              className={compactSecondaryButtonClass}
                              onClick={() => setInstructionsDomain(dom)}
                              title="Lihat record DNS yang dibutuhkan"
                            >
                              <FileText className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                              <span>DNS</span>
                            </button>

                            {canManage && (
                              <button
                                type="button"
                                className="inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-control border border-transparent bg-transparent text-ink-muted [transition:background-color_120ms,color_120ms,border-color_120ms] hover:border-[rgba(239,95,107,0.25)] hover:bg-[rgba(239,95,107,0.08)] hover:text-[var(--color-danger)]"
                                onClick={() => setDeletingDomain(dom)}
                                title="Hapus Domain"
                                aria-label={`Hapus Domain ${dom.hostname}`}
                              >
                                <Trash2
                                  className="h-3.5 w-3.5"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* TAB 2: Platform Subdomains */}
      {activeTab === "platform" && (
        <section aria-labelledby="platform-subdomains-heading">
          <div className="mb-[16px] flex items-start gap-[10px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[16px] py-[12px]">
            <Info
              className="mt-[1px] h-4 w-4 flex-none text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
              <strong className="font-medium text-ink-console">Routing platform otomatis.</strong>{" "}
              Setiap Service yang berjalan di node ini langsung bisa diakses lewat subdomain HTTPS
              privatnya melalui edge proxy, dengan SSL otomatis tanpa konfigurasi tambahan.
            </p>
          </div>

          <div className="overflow-x-auto rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
            {services.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-[20px] py-[56px] text-center">
                <Server
                  className="mb-[12px] h-7 w-7 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h3 className="m-0 text-[15px] font-medium text-ink">Belum ada Service</h3>
                <p className="mt-[6px] max-w-md text-[13px] leading-[1.5] text-ink-muted">
                  Buat dan deploy Service di dalam Project mana pun untuk mendapatkan subdomain
                  platform otomatis.
                </p>
              </div>
            ) : (
              <table className={domainsTableClass}>
                <thead>
                  <tr>
                    <th scope="col">Service</th>
                    <th scope="col">Project</th>
                    <th scope="col">URL subdomain platform</th>
                    <th scope="col">TLS edge</th>
                    <th scope="col">Port container</th>
                    <th scope="col">Status Service</th>
                    <th scope="col" className="text-right">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((srv) => (
                    <tr key={srv.id}>
                      <td>
                        <Link
                          href={`/dashboard/services/${srv.id}`}
                          className="text-[13px] font-medium text-ink no-underline transition-colors hover:text-accent"
                        >
                          {srv.name}
                        </Link>
                      </td>

                      <td>
                        <Link
                          href={`/dashboard/projects/${srv.projectId}`}
                          className="inline-flex items-center gap-[6px] text-[13px] text-ink-muted no-underline transition-colors hover:text-ink-console"
                        >
                          <Layers
                            className="h-3.5 w-3.5 text-ink-muted"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                          <span>{srv.projectName}</span>
                        </Link>
                      </td>

                      <td>
                        <div className="flex items-center gap-[6px]">
                          <span className="font-mono text-[12px] text-ink-console">{srv.url}</span>
                          <button
                            type="button"
                            onClick={() => copyText(srv.url, srv.id, "URL platform")}
                            className="inline-flex h-[24px] w-[24px] flex-none cursor-pointer items-center justify-center rounded-control-sm border-0 bg-transparent text-ink-muted hover:bg-[var(--color-surface-raised)] hover:text-ink-console"
                            title="Salin URL"
                            aria-label={`Salin URL ${srv.name}`}
                          >
                            {copiedKey === srv.id ? (
                              <Check
                                className="h-3 w-3 text-accent"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            ) : (
                              <Copy className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </td>

                      <td>
                        <span className="inline-flex items-center gap-[6px] text-[12px] text-ink-muted">
                          <ShieldCheck className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                          <span>TLS wildcard</span>
                        </span>
                      </td>

                      <td className="text-[11.5px]! tabular-nums text-ink-muted!">
                        :{srv.containerPort}
                      </td>

                      <td>
                        <span
                          className={`inline-flex items-center gap-[6px] text-[12px] ${statusTone(srv.status)}`}
                        >
                          <span
                            className="h-[6px] w-[6px] rounded-full bg-current"
                            aria-hidden="true"
                          />
                          <span>{serviceStatusLabel(srv.status)}</span>
                        </span>
                      </td>

                      <td className="text-right">
                        <a
                          href={srv.url}
                          target="_blank"
                          rel="noreferrer"
                          className={`${compactSecondaryButtonClass} gap-1`}
                        >
                          <span>Buka</span>
                          <ExternalLink className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: DNS Setup Guide */}
      {activeTab === "guide" && (
        <section aria-labelledby="dns-guide-heading" className="space-y-[16px]">
          <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px]">
            <h2 id="dns-guide-heading" className="m-0 mb-[6px] text-[15px] font-medium text-ink">
              Cara kerja routing Domain
            </h2>
            <p className="m-0 mb-[20px] text-[13px] leading-[1.6] text-ink-muted">
              Stealth Hosting memakai reverse proxy edge (Caddy) dengan sertifikat Let&apos;s
              Encrypt dan ZeroSSL otomatis sesuai permintaan. Mengarahkan Domain kustom biasanya
              selesai dalam 2 menit.
            </p>

            <div className="grid grid-cols-1 gap-[12px] md:grid-cols-2">
              {/* Step 1 */}
              <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-[16px]">
                <div className="mb-[12px] flex h-[22px] w-[22px] items-center justify-center rounded-full border border-[var(--color-border)] text-[11px] font-medium tabular-nums text-ink-muted">
                  1
                </div>
                <h3 className="m-0 mb-[4px] text-[13.5px] font-medium text-ink">
                  Tambahkan Domain ke Service
                </h3>
                <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
                  Klik <strong className="font-medium text-ink-console">Tambah Domain</strong>,
                  pilih Service tujuan, lalu masukkan hostname tanpa protokol (mis.{" "}
                  <code className="font-mono text-[12px] text-ink-console">api.example.com</code>).
                </p>
              </div>

              {/* Step 2 */}
              <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-[16px]">
                <div className="mb-[12px] flex h-[22px] w-[22px] items-center justify-center rounded-full border border-[var(--color-border)] text-[11px] font-medium tabular-nums text-ink-muted">
                  2
                </div>
                <h3 className="m-0 mb-[4px] text-[13.5px] font-medium text-ink">
                  Terbitkan record TXT untuk verifikasi
                </h3>
                <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
                  Di penyedia DNS Anda (Cloudflare, GoDaddy, Namecheap), buat{" "}
                  <strong className="font-medium text-ink-console">record TXT</strong> di{" "}
                  <code className="font-mono text-[12px] text-ink-console">
                    _stealth-verify.&lt;hostname&gt;
                  </code>{" "}
                  dengan nilai token yang dibuat sistem.
                </p>
              </div>

              {/* Step 3 */}
              <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-[16px]">
                <div className="mb-[12px] flex h-[22px] w-[22px] items-center justify-center rounded-full border border-[var(--color-border)] text-[11px] font-medium tabular-nums text-ink-muted">
                  3
                </div>
                <h3 className="m-0 mb-[4px] text-[13.5px] font-medium text-ink">
                  Arahkan record CNAME atau A
                </h3>
                <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
                  Untuk subdomain (mis.{" "}
                  <code className="font-mono text-[12px] text-ink-console">api.example.com</code>),
                  tambahkan CNAME yang mengarah ke Domain platform. Untuk Domain apex/root,
                  tambahkan record A yang mengarah ke IP edge platform.
                </p>
              </div>

              {/* Step 4 */}
              <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-[16px]">
                <div className="mb-[12px] flex h-[22px] w-[22px] items-center justify-center rounded-full border border-[var(--color-border)] text-[11px] font-medium tabular-nums text-ink-muted">
                  4
                </div>
                <h3 className="m-0 mb-[4px] text-[13.5px] font-medium text-ink">
                  Verifikasi dan TLS otomatis
                </h3>
                <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
                  Klik <strong className="font-medium text-ink-console">Verifikasi</strong>. Setelah
                  DNS terbaca, edge proxy memasang rute dan menerbitkan sertifikat TLS otomatis
                  tanpa downtime.
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* MODAL 1: Add Custom Domain */}
      {addModalOpen && (
        <ModalDialog labelledBy="add-domain-title" onClose={() => setAddModalOpen(false)}>
          <div className="supabase-modal-header flex items-center justify-between gap-[12px] px-[20px] py-[16px]">
            <div className="min-w-0">
              <h2 id="add-domain-title" className="m-0 text-[15px] font-medium text-ink">
                Tambah Domain
              </h2>
            </div>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setAddModalOpen(false)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleAddDomain}>
            <div className="supabase-modal-body space-y-[16px]">
              {addError && (
                <div
                  className="dashboard-alert is-error m-0! rounded-card border px-[14px] py-[12px] text-[13px]"
                  role="alert"
                >
                  {addError}
                </div>
              )}

              {availableServices.length === 0 ? (
                <div className="rounded-control border border-[rgba(217,164,65,0.3)] bg-[rgba(217,164,65,0.08)] px-[12px] py-[10px] text-[12.5px] leading-[1.5] text-[var(--color-warning)]">
                  Semua Service di Organization ini sudah punya Domain kustom. Satu Service
                  mendukung satu Domain.
                </div>
              ) : (
                <>
                  <div>
                    <label
                      htmlFor="service-select"
                      className="mb-[6px]! block text-[12.5px]! text-ink-muted!"
                    >
                      Service tujuan
                    </label>
                    <select
                      id="service-select"
                      value={selectedServiceId}
                      onChange={(e) => setSelectedServiceId(e.target.value)}
                      className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[10px] text-[13px] text-ink-console outline-none transition-colors focus:border-[var(--color-accent)]"
                      required
                    >
                      {availableServices.map((srv) => (
                        <option key={srv.id} value={srv.id}>
                          {srv.name} ({srv.projectName})
                        </option>
                      ))}
                    </select>
                    <span className="mt-[4px] block text-[11.5px] text-ink-muted">
                      Permintaan masuk ke Domain ini akan diarahkan ke Service tersebut.
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor="hostname-input"
                      className="mb-[6px]! block text-[12.5px]! text-ink-muted!"
                    >
                      Hostname
                    </label>
                    <input
                      id="hostname-input"
                      type="text"
                      placeholder="mis. app.perusahaan.com"
                      value={newHostname}
                      onChange={(e) => setNewHostname(e.target.value)}
                      required
                      className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[10px] font-mono text-[13px] text-ink-console outline-none transition-colors focus:border-[var(--color-accent)]"
                      autoFocus
                    />
                    <span className="mt-[4px] block text-[11.5px] text-ink-muted">
                      Masukkan hostname tanpa <code className="font-mono">https://</code> dan tanpa
                      garis miring di akhir.
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="supabase-modal-footer">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setAddModalOpen(false)}
                disabled={busyAdd}
              >
                Batal
              </button>
              <button
                type="submit"
                className="supabase-btn-green"
                disabled={busyAdd || availableServices.length === 0 || !newHostname.trim()}
              >
                {busyAdd ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    Menyimpan
                  </>
                ) : (
                  "Simpan"
                )}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* MODAL 2: DNS Instructions */}
      {instructionsDomain && (
        <ModalDialog
          labelledBy="instructions-title"
          onClose={() => setInstructionsDomain(null)}
          className="max-w-xl"
        >
          <div className="supabase-modal-header flex items-center justify-between gap-[12px] px-[20px] py-[16px]">
            <div className="min-w-0 flex-1">
              <h2
                id="instructions-title"
                className="m-0 truncate font-mono text-[13px] font-medium text-ink"
              >
                DNS untuk {instructionsDomain.hostname}
              </h2>
            </div>
            <button
              type="button"
              className={`${modalCloseClass} shrink-0`}
              onClick={() => setInstructionsDomain(null)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <div className="supabase-modal-body space-y-[12px]">
            <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
              Tambahkan record berikut di penyedia DNS Anda (Cloudflare, AWS Route 53, Namecheap,
              dan lainnya) untuk memverifikasi kepemilikan dan mengarahkan trafik.
            </p>

            {/* Record 1: TXT Record */}
            <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[14px]">
              <div className="mb-[10px] flex items-center justify-between border-b border-[var(--color-border)] pb-[8px]">
                <div className="flex items-center gap-[8px]">
                  <span className={dnsRecordTagClass}>TXT</span>
                  <span className="text-[12.5px] font-medium text-ink-console">
                    Verifikasi kepemilikan
                  </span>
                </div>
                <span className="text-[11px] text-ink-muted">Wajib</span>
              </div>

              <div className="space-y-[8px]">
                <div>
                  <span className="mb-[4px] block text-[11px] text-ink-muted">Nama record</span>
                  <div className="flex items-center justify-between gap-[8px] rounded-control-sm border border-[var(--color-border)] bg-console px-[10px] py-[7px]">
                    <code className="break-all font-mono text-[12px] text-ink-console">
                      {instructionsDomain.instructions.txt.name}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          instructionsDomain.instructions.txt.name,
                          "txt-name",
                          "Nama record TXT",
                        )
                      }
                      className="flex-none cursor-pointer border-0 bg-transparent p-[2px] text-ink-muted transition-colors hover:text-ink"
                      title="Salin nama record TXT"
                    >
                      {copiedKey === "txt-name" ? (
                        <Check
                          className="h-3.5 w-3.5 text-accent"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <span className="mb-[4px] block text-[11px] text-ink-muted">Nilai record</span>
                  <div className="flex items-center justify-between gap-[8px] rounded-control-sm border border-[var(--color-border)] bg-console px-[10px] py-[7px]">
                    <code className="break-all font-mono text-[12px] text-ink-console">
                      {instructionsDomain.instructions.txt.value}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(instructionsDomain.instructions.txt.value, "txt-val", "Nilai TXT")
                      }
                      className="flex-none cursor-pointer border-0 bg-transparent p-[2px] text-ink-muted transition-colors hover:text-ink"
                      title="Salin nilai TXT"
                    >
                      {copiedKey === "txt-val" ? (
                        <Check
                          className="h-3.5 w-3.5 text-accent"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Record 2: CNAME or A Record */}
            <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[14px]">
              <div className="mb-[10px] flex items-center justify-between border-b border-[var(--color-border)] pb-[8px]">
                <div className="flex items-center gap-[8px]">
                  <span className={dnsRecordTagClass}>CNAME</span>
                  <span className="text-[12.5px] font-medium text-ink-console">Routing trafik</span>
                </div>
                <span className="text-[11px] text-ink-muted">Wajib</span>
              </div>

              <div className="space-y-[8px]">
                <div>
                  <span className="mb-[4px] block text-[11px] text-ink-muted">Nama record</span>
                  <div className="flex items-center justify-between gap-[8px] rounded-control-sm border border-[var(--color-border)] bg-console px-[10px] py-[7px]">
                    <code className="break-all font-mono text-[12px] text-ink-console">
                      {instructionsDomain.instructions.cname.name}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          instructionsDomain.instructions.cname.name,
                          "cname-name",
                          "Nama record CNAME",
                        )
                      }
                      className="flex-none cursor-pointer border-0 bg-transparent p-[2px] text-ink-muted transition-colors hover:text-ink"
                      title="Salin nama record CNAME"
                    >
                      {copiedKey === "cname-name" ? (
                        <Check
                          className="h-3.5 w-3.5 text-accent"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <span className="mb-[4px] block text-[11px] text-ink-muted">Target</span>
                  <div className="flex items-center justify-between gap-[8px] rounded-control-sm border border-[var(--color-border)] bg-console px-[10px] py-[7px]">
                    <code className="break-all font-mono text-[12px] text-ink-console">
                      {instructionsDomain.instructions.cname.value}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          instructionsDomain.instructions.cname.value,
                          "cname-val",
                          "Target CNAME",
                        )
                      }
                      className="flex-none cursor-pointer border-0 bg-transparent p-[2px] text-ink-muted transition-colors hover:text-ink"
                      title="Salin target CNAME"
                    >
                      {copiedKey === "cname-val" ? (
                        <Check
                          className="h-3.5 w-3.5 text-accent"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {instructionsDomain.instructions.a.value && (
                  <div className="pt-[2px]">
                    <span className="mb-[4px] block text-[11px] text-ink-muted">
                      Untuk Domain apex/root, gunakan record A yang mengarah ke:
                    </span>
                    <code className="inline-block font-mono text-[12px] text-ink-console">
                      {instructionsDomain.instructions.a.value}
                    </code>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="supabase-modal-footer">
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => setInstructionsDomain(null)}
            >
              Tutup
            </button>
            {canManage && (
              <button
                type="button"
                className="supabase-btn-green"
                onClick={() => void handleVerify(instructionsDomain)}
                disabled={verifyingId === instructionsDomain.id}
              >
                {verifyingId === instructionsDomain.id ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    Memeriksa DNS
                  </>
                ) : (
                  "Verifikasi sekarang"
                )}
              </button>
            )}
          </div>
        </ModalDialog>
      )}

      {/* MODAL 3: Delete Domain Confirmation */}
      {deletingDomain && (
        <ModalDialog labelledBy="delete-domain-title" onClose={() => setDeletingDomain(null)}>
          <div className="supabase-modal-header flex items-center justify-between px-[20px] py-[16px]">
            <div className="flex items-center gap-[8px]">
              <Trash2
                className="h-4 w-4 text-[var(--color-danger)]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <h2 id="delete-domain-title" className="m-0 text-[15px] font-medium text-ink">
                Hapus Domain
              </h2>
            </div>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setDeletingDomain(null)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <div className="supabase-modal-body space-y-[12px]">
            {deleteError && (
              <div
                className="dashboard-alert is-error m-0! rounded-card border px-[14px] py-[12px] text-[13px]"
                role="alert"
              >
                {deleteError}
              </div>
            )}
            <p className="m-0 text-[13px] leading-[1.55] text-ink-console">
              Hapus{" "}
              <strong className="font-mono font-medium text-ink">{deletingDomain.hostname}</strong>?
              Aturan routing dan status sertifikat TLS-nya di edge proxy akan dihapus segera.
            </p>
            <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
              Service{" "}
              <strong className="font-medium text-ink-console">{deletingDomain.serviceName}</strong>{" "}
              tetap berjalan normal di subdomain platform.
            </p>
          </div>

          <div className="supabase-modal-footer">
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => setDeletingDomain(null)}
              disabled={busyDelete}
            >
              Batal
            </button>
            <button
              type="button"
              className={dangerButtonClass}
              onClick={() => void handleDeleteDomain()}
              disabled={busyDelete}
            >
              {busyDelete ? (
                <>
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  Menghapus
                </>
              ) : (
                "Hapus Domain"
              )}
            </button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
