"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Building,
  Shield,
  Copy,
  Check,
  AlertTriangle,
  Trash2,
  LogOut,
  CreditCard,
  ArrowRight,
  Info,
  Loader2,
  Calendar,
} from "lucide-react";
import { authClient, useActiveMember, useActiveOrganization } from "@/lib/auth-client";
import { QUOTAS } from "@/lib/platform/quota-limits";
import { formatDateTime } from "@/lib/format";
import { useToast } from "@/components/toast-context";
import { copyToClipboard } from "@/lib/clipboard";
import { useGsapEntrance } from "@/lib/animation/use-gsap-entrance";

import { dangerButtonClass, secondaryButtonClass } from "@/components/ui-classes";

export const settingsInputClass = [
  "w-full h-[36px]! border border-[var(--color-border)] focus:border-[var(--color-accent)] py-0 px-[12px]",
  "rounded-control bg-[var(--color-surface)] text-ink-console text-[13px]! outline-none",
  "[transition:border-color_150ms_ease] focus:[box-shadow:none]!",
].join(" ");

function roleLabel(value: string) {
  return value
    .split(",")
    .map((role) => role.trim())
    .filter(Boolean)
    .map((role) => role.charAt(0).toUpperCase() + role.slice(1))
    .join(", ");
}

export default function SettingsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { data: organization, isPending: orgPending } = useActiveOrganization();
  const { data: activeMember, isPending: memberPending } = useActiveMember();
  const isLoading = orgPending || memberPending;

  const [name, setName] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Better Auth stores multiple roles as a comma-separated string.
  const activeRoles = activeMember?.role.split(",").map((role) => role.trim()) ?? [];
  const isOwner = activeRoles.includes("owner");
  const organizationName = organization?.name ?? "";

  const containerRef = useGsapEntrance([
    { targets: ".settings-metric-card", y: 12, duration: 0.35, stagger: 0.05 },
    { targets: ".settings-card", y: 16, duration: 0.4, stagger: 0.08, delay: 0.1 },
  ]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(organizationName).then((value) => {
      if (!cancelled) setName(value);
    });
    return () => {
      cancelled = true;
    };
  }, [organizationName]);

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

  async function handleRename(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organization || !name.trim()) return;

    setBusy(true);
    setError("");

    try {
      const result = await authClient.organization.update({
        organizationId: organization.id,
        data: { name: name.trim() },
      });

      if (result.error) {
        setError(result.error.message ?? "Gagal mengganti nama Organization. Coba lagi.");
      } else {
        toast.success("Nama Organization diperbarui", `Nama baru: "${name.trim()}".`);
        await authClient.getSession({ query: { disableCookieCache: true } });
        router.refresh();
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Terjadi kesalahan tak terduga. Coba lagi.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteOrganization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organization) return;

    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/organizations/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation, organizationId: organization.id }),
      });
      const result = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        throw new Error(result.error?.message ?? "Gagal menghapus Organization. Coba lagi.");
      }
      toast.success("Organization dihapus", "Mengalihkan ke daftar Organization.");
      setBusy(false);
      router.push("/dashboard/organizations");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gagal menghapus Organization. Coba lagi.");
      setBusy(false);
    }
  }

  async function handleLeaveOrganization() {
    if (!organization) return;
    if (
      !window.confirm(
        `Keluar dari ${organization.name}? Akses ke semua Project hilang sampai diundang kembali.`,
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/organizations/leave", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId: organization.id }),
      });
      const result = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        throw new Error(result.error?.message ?? "Gagal keluar dari Organization. Coba lagi.");
      }
      toast.success("Keluar dari Organization", `Akses ke ${organization.name} sudah dilepas.`);
      setBusy(false);
      router.push("/dashboard/organizations");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Gagal keluar dari Organization. Coba lagi.",
      );
      setBusy(false);
    }
  }

  return (
    <div
      ref={containerRef}
      className="mx-auto w-full max-w-[1440px] px-[32px] pb-[64px] pt-[32px] [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:pb-[48px] [@media(max-width:720px)]:pt-[24px]"
    >
      <header className="mb-[24px] flex flex-wrap items-end justify-between gap-[16px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-[10px]">
            <h1 className="m-0 text-[24px]! font-semibold! tracking-[-0.01em]! text-ink">
              Pengaturan Organization
            </h1>
            <span className="inline-flex items-center gap-[6px] rounded-control-sm border border-[var(--color-border)] px-[7px] py-[2px] text-[11px] text-ink-muted">
              <span className="h-[6px] w-[6px] rounded-full bg-accent" aria-hidden="true" />
              Paket gratis
            </span>
          </div>
          <p className="mt-[4px] text-[13px] leading-[1.4] text-ink-muted">
            Detail Organization, Role akses, dan preferensi untuk{" "}
            {organization?.name ?? "Organization ini"}.
          </p>
        </div>

        <span className="settings-role-badge inline-flex items-center gap-[6px] text-[12px] text-ink-muted">
          <Shield className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          <span>{roleLabel(activeMember?.role ?? "Member")}</span>
        </span>
      </header>

      {/* Global Alerts */}
      {error ? (
        <div
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] leading-[1.5] text-[var(--color-danger)]"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {/* Overview Metadata Cards */}
      <section
        className="mb-[24px] grid grid-cols-1 gap-[12px] sm:grid-cols-2 lg:grid-cols-4"
        aria-label="Identitas Organization"
      >
        <div className="settings-metric-card flex flex-col gap-[6px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px] [transition:border-color_150ms_ease] hover:border-[#3e443e]">
          <div className="flex items-center justify-between gap-[8px]">
            <span className="text-[11.5px] text-ink-muted">Nama Organization</span>
            <Building className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          </div>
          {isLoading ? (
            <div className="my-[2px] h-6 w-3/4 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          ) : (
            <span
              className="truncate text-[16px] font-medium leading-[1.3] text-ink"
              title={organization?.name}
            >
              {organization?.name ?? "-"}
            </span>
          )}
          <span className="text-[11.5px] text-ink-muted">Nama tampilan</span>
        </div>

        <div className="settings-metric-card flex flex-col gap-[6px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px] [transition:border-color_150ms_ease] hover:border-[#3e443e]">
          <div className="flex items-center justify-between gap-[8px]">
            <span className="text-[11.5px] text-ink-muted">Slug Organization</span>
            <button
              type="button"
              onClick={() => copyText(organization?.slug ?? "", "slug", "Slug")}
              className="cursor-pointer border-0 bg-transparent p-0 text-ink-muted [transition:color_120ms] hover:text-ink-console"
              title="Salin slug Organization"
              aria-label="Salin slug Organization"
            >
              {copiedKey === "slug" ? (
                <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              ) : (
                <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
            </button>
          </div>
          {isLoading ? (
            <div className="my-[2px] h-6 w-28 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          ) : (
            <span
              className="truncate font-mono text-[13px] leading-[1.3] text-ink-console"
              title={organization?.slug}
            >
              {organization?.slug ?? "-"}
            </span>
          )}
          <span className="text-[11.5px] text-ink-muted">Penanda routing unik</span>
        </div>

        <div className="settings-metric-card flex flex-col gap-[6px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px] [transition:border-color_150ms_ease] hover:border-[#3e443e]">
          <div className="flex items-center justify-between gap-[8px]">
            <span className="text-[11.5px] text-ink-muted">ID Organization</span>
            <button
              type="button"
              onClick={() => copyText(organization?.id ?? "", "id", "ID Organization")}
              className="cursor-pointer border-0 bg-transparent p-0 text-ink-muted [transition:color_120ms] hover:text-ink-console"
              title="Salin UUID"
              aria-label="Salin UUID Organization"
            >
              {copiedKey === "id" ? (
                <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              ) : (
                <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
            </button>
          </div>
          {isLoading ? (
            <div className="my-[2px] h-6 w-36 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          ) : (
            <span
              className="truncate font-mono text-[11.5px] leading-[1.3] text-ink-console"
              title={organization?.id}
            >
              {organization?.id ?? "-"}
            </span>
          )}
          <span className="text-[11.5px] text-ink-muted">UUID sistem</span>
        </div>

        <div className="settings-metric-card flex flex-col gap-[6px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px] [transition:border-color_150ms_ease] hover:border-[#3e443e]">
          <div className="flex items-center justify-between gap-[8px]">
            <span className="text-[11.5px] text-ink-muted">Dibuat</span>
            <Calendar className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          </div>
          {isLoading ? (
            <div className="my-[2px] h-6 w-24 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          ) : (
            <span className="truncate text-[12.5px] leading-[1.3] tabular-nums text-ink-console">
              {organization?.createdAt
                ? formatDateTime(
                    organization.createdAt instanceof Date
                      ? organization.createdAt.toISOString()
                      : String(organization.createdAt),
                  )
                : "Tidak tersedia"}
            </span>
          )}
          <span className="text-[11.5px] text-ink-muted">Registrasi awal</span>
        </div>
      </section>

      {/* Main Settings Sections */}
      <div className="space-y-[16px]">
        {/* SECTION 1: General Details */}
        <section
          className="settings-card overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]"
          aria-labelledby="general-settings-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-[12px] border-b border-[var(--color-border)] px-[20px] py-[14px]">
            <div className="flex items-center gap-[8px]">
              <Building className="h-4 w-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
              <h2
                id="general-settings-heading"
                className="text-[13.5px] font-medium text-ink-console"
              >
                Informasi umum
              </h2>
            </div>
            <span className="text-[11.5px] text-ink-muted">Identitas tampilan</span>
          </div>

          {isOwner ? (
            <form onSubmit={handleRename}>
              <div className="space-y-4 p-[20px]">
                <div>
                  <div className="mb-[6px] flex items-center justify-between gap-[8px]">
                    <label htmlFor="org-name-input" className="text-[12px]! text-ink-muted!">
                      Nama Organization
                    </label>
                    <span className="text-[11px] tabular-nums text-ink-muted">
                      {name.length} / 80
                    </span>
                  </div>
                  <input
                    id="org-name-input"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                    required
                    className={settingsInputClass}
                    placeholder="mis. Acme Corp"
                  />
                  <p className="mt-[6px] text-[11.5px] leading-[1.5] text-ink-muted">
                    Nama ini tampil di navigasi atas console.
                  </p>
                </div>

                <div>
                  <label className="mb-[6px] block text-[12px]! text-ink-muted!">
                    Slug Organization (tidak dapat diubah)
                  </label>
                  <div className="flex items-center justify-between gap-[12px] rounded-control border border-[var(--color-border)] bg-[var(--color-canvas)] px-[10px] py-[8px]">
                    <code className="truncate font-mono text-[12px] text-ink-console">
                      {organization?.slug}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(organization?.slug ?? "", "slug-inner", "Slug")}
                      className="flex-none cursor-pointer border-0 bg-transparent p-0 text-ink-muted [transition:color_120ms] hover:text-ink-console"
                      title="Salin slug"
                      aria-label="Salin slug Organization"
                    >
                      {copiedKey === "slug-inner" ? (
                        <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                      ) : (
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-[12px] border-t border-[var(--color-border)] px-[20px] py-[12px]">
                <span className="text-[11.5px] text-ink-muted">
                  Perubahan nama berlaku langsung di seluruh dashboard.
                </span>
                <button
                  type="submit"
                  className="supabase-btn-green"
                  disabled={busy || !name.trim() || name.trim() === organization?.name}
                >
                  {busy ? (
                    <>
                      <Loader2 className="mr-[6px] h-3.5 w-3.5 animate-spin" />
                      Menyimpan
                    </>
                  ) : (
                    <>
                      <Check className="mr-[6px] h-3.5 w-3.5" strokeWidth={1.5} />
                      Simpan
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="p-[20px]">
              <div className="flex items-start gap-[10px] rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-[14px] py-[12px]">
                <Info
                  className="mt-[1px] h-4 w-4 flex-shrink-0 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
                  Role{" "}
                  <strong className="font-medium text-ink-console">
                    {roleLabel(activeMember?.role ?? "member")}
                  </strong>{" "}
                  hanya memiliki akses baca. Hanya owner yang dapat mengubah detail Organization
                  atau mengelola penagihan.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* SECTION 2: Plan & Entitlements */}
        <section
          className="settings-card overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]"
          aria-labelledby="plan-settings-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-[12px] border-b border-[var(--color-border)] px-[20px] py-[14px]">
            <div className="flex items-center gap-[8px]">
              <CreditCard className="h-4 w-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
              <h2 id="plan-settings-heading" className="text-[13.5px] font-medium text-ink-console">
                Paket dan kuota
              </h2>
            </div>
            <span className="text-[11.5px] text-ink-muted">Batas resource</span>
          </div>

          <div className="p-[20px]">
            <p className="mb-[16px] text-[12.5px] leading-[1.55] text-ink-muted">
              Organization ini memakai{" "}
              <strong className="font-medium text-ink-console">Paket gratis</strong>, cukup untuk
              lingkungan pengembangan self-hosted, aplikasi internal, dan workload container.
            </p>

            <div className="grid grid-cols-1 gap-[10px_24px] sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex items-center gap-[8px] text-[12.5px] text-ink-console">
                <Check
                  className="h-3.5 w-3.5 flex-shrink-0 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>Hingga {QUOTAS.projectsPerOrganization} Project</span>
              </div>
              <div className="flex items-center gap-[8px] text-[12.5px] text-ink-console">
                <Check
                  className="h-3.5 w-3.5 flex-shrink-0 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>
                  Hingga {QUOTAS.servicesPerOrganization} Service Docker (
                  {QUOTAS.servicesPerProject} per Project)
                </span>
              </div>
              <div className="flex items-center gap-[8px] text-[12.5px] text-ink-console">
                <Check
                  className="h-3.5 w-3.5 flex-shrink-0 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>Database terkelola</span>
              </div>
              <div className="flex items-center gap-[8px] text-[12.5px] text-ink-console">
                <Check
                  className="h-3.5 w-3.5 flex-shrink-0 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>Backup harian otomatis</span>
              </div>
              <div className="flex items-center gap-[8px] text-[12.5px] text-ink-console">
                <Check
                  className="h-3.5 w-3.5 flex-shrink-0 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>Routing TLS Domain kustom</span>
              </div>
              <div className="flex items-center gap-[8px] text-[12.5px] text-ink-console">
                <Check
                  className="h-3.5 w-3.5 flex-shrink-0 text-ink-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>Edge Caddy tanpa downtime</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-[12px] border-t border-[var(--color-border)] px-[20px] py-[12px]">
            <span className="text-[11.5px] text-ink-muted">
              Butuh batas lebih tinggi atau node khusus?
            </span>
            <Link
              href="/dashboard/usage"
              className={`${secondaryButtonClass} gap-[6px] text-[12px]`}
            >
              <span>Lihat penggunaan</span>
              <ArrowRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            </Link>
          </div>
        </section>

        {/* SECTION 3: Danger Zone */}
        {isOwner ? (
          <section
            className="settings-card overflow-hidden rounded-card border border-[rgba(239,95,107,0.28)] bg-[var(--color-surface)]"
            aria-labelledby="danger-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-[12px] border-b border-[var(--color-border)] px-[20px] py-[14px]">
              <div className="flex items-center gap-[8px]">
                <AlertTriangle
                  className="h-4 w-4 text-[var(--color-danger)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h2
                  id="danger-heading"
                  className="text-[13.5px] font-medium text-[var(--color-danger)]"
                >
                  Zona bahaya
                </h2>
              </div>
              <span className="text-[11.5px] text-ink-muted">Tindakan permanen</span>
            </div>

            <div className="space-y-4 p-[20px]">
              <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
                Menghapus{" "}
                <strong className="font-medium text-ink-console">{organization?.name}</strong> akan
                langsung menghentikan semua container, menghapus volume persisten, menghapus
                Database terkelola, mencabut sertifikat Domain, dan menutup akses semua Member.
                Tindakan ini tidak dapat dibatalkan.
              </p>

              <form onSubmit={handleDeleteOrganization} className="space-y-3">
                <div>
                  <label
                    htmlFor="confirm-delete-input"
                    className="mb-[6px] block text-[12px]! text-ink-muted!"
                  >
                    Ketik{" "}
                    <strong className="font-medium text-ink-console">{organization?.name}</strong>{" "}
                    untuk konfirmasi
                  </label>
                  <input
                    id="confirm-delete-input"
                    type="text"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    placeholder={organization?.name}
                    autoComplete="off"
                    spellCheck="false"
                    required
                    className={settingsInputClass}
                  />
                </div>

                <div className="pt-[4px]">
                  <button
                    type="submit"
                    className={dangerButtonClass}
                    disabled={busy || confirmation.trim() !== organization?.name}
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Menghapus
                      </>
                    ) : (
                      <>
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                        Hapus Organization
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </section>
        ) : (
          <section
            className="settings-card overflow-hidden rounded-card border border-[rgba(239,95,107,0.28)] bg-[var(--color-surface)]"
            aria-labelledby="leave-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-[12px] border-b border-[var(--color-border)] px-[20px] py-[14px]">
              <div className="flex items-center gap-[8px]">
                <LogOut
                  className="h-4 w-4 text-[var(--color-danger)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h2
                  id="leave-heading"
                  className="text-[13.5px] font-medium text-[var(--color-danger)]"
                >
                  Keluar dari Organization
                </h2>
              </div>
              <span className="text-[11.5px] text-ink-muted">Cabut keanggotaan</span>
            </div>

            <div className="p-[20px]">
              <p className="mb-[16px] text-[12.5px] leading-[1.55] text-ink-muted">
                Cabut keanggotaan dari{" "}
                <strong className="font-medium text-ink-console">{organization?.name}</strong>.
                Akses ke semua Project, Service, dan Database langsung hilang sampai owner
                mengundang kembali.
              </p>

              <button
                type="button"
                className={dangerButtonClass}
                onClick={() => void handleLeaveOrganization()}
                disabled={busy}
              >
                {busy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Keluar
                  </>
                ) : (
                  <>
                    <LogOut className="h-4 w-4" strokeWidth={1.5} />
                    Keluar
                  </>
                )}
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
