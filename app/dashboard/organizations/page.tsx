"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, X, Loader2 } from "lucide-react";
import { authClient, useListOrganizations } from "@/lib/auth-client";
import { useToast } from "@/components/toast-context";
import { useGsapEntrance } from "@/lib/animation/use-gsap-entrance";
import { ModalDialog } from "@/components/supabase-modal";

import {
  modalCloseClass,
  secondaryButtonClass,
  spacedSecondaryButtonClass,
} from "@/components/ui-classes";

function OrgHexIcon() {
  return (
    <div
      className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-control-sm bg-[var(--color-surface-raised)] text-ink-muted"
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" fill="none" className="h-[18px] w-[18px]" stroke="currentColor">
        <circle cx="12" cy="7" r="2.5" fill="currentColor" />
        <circle cx="7" cy="15" r="2.5" fill="currentColor" />
        <circle cx="17" cy="15" r="2.5" fill="currentColor" />
      </svg>
    </div>
  );
}

export default function OrganizationsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { data: organizations, isPending } = useListOrganizations();

  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [busy, setBusy] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const orgList = useMemo(() => organizations ?? [], [organizations]);

  const filteredOrgs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orgList;
    return orgList.filter((org) => org.name.toLowerCase().includes(q));
  }, [orgList, search]);

  const gridRef = useGsapEntrance({ targets: ".org-card", y: 14, duration: 0.35, stagger: 0.05 }, [
    filteredOrgs.length,
    isPending,
  ]);

  async function handleSelectOrg(orgId: string) {
    setSwitchingId(orgId);
    setError("");
    try {
      const result = await authClient.organization.setActive({ organizationId: orgId });
      if (result.error) {
        setError(result.error.message ?? "Gagal mengganti Organization. Coba lagi.");
        setSwitchingId(null);
        return;
      }
      router.push("/dashboard/projects");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gagal mengganti Organization. Coba lagi.");
      setSwitchingId(null);
    }
  }

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = orgName.trim();
    const slug = trimmed
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    if (!trimmed || !slug) {
      setError("Masukkan nama Organization yang valid.");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const result = await authClient.organization.create({
        name: trimmed,
        slug: `${slug}-${crypto.randomUUID().slice(0, 8)}`,
      });

      if (result.error) {
        setError(result.error.message || "Gagal membuat Organization. Coba lagi.");
        setBusy(false);
        return;
      }

      setModalOpen(false);
      setOrgName("");
      toast.success("Organization dibuat", `"${trimmed}" siap dipakai.`);
      // Navigate to projects
      router.push("/dashboard/projects");
    } catch {
      setError("Gagal membuat Organization. Coba lagi.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-[calc(100dvh_-_48px)] bg-console px-[32px] py-[40px] text-ink-console [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:py-[24px]">
      <div className="mx-auto max-w-[1100px]">
        <h1 className="m-0 mb-[24px] text-[24px]! font-semibold! text-ink">Organization Anda</h1>

        <div className="mb-[24px] flex flex-wrap items-center justify-between gap-[16px]">
          <div className="relative w-[280px] max-w-full">
            <Search
              className="pointer-events-none absolute top-1/2 left-[12px] h-[15px] w-[15px] -translate-y-1/2 text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="search"
              placeholder="Cari Organization"
              aria-label="Cari Organization"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-[36px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] py-0 pr-[32px] pl-[34px] text-[13px]! text-ink-console outline-none transition-colors placeholder:text-ink-muted focus:border-[var(--color-accent)]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute top-1/2 right-[10px] flex -translate-y-1/2 cursor-pointer items-center justify-center border-0 bg-transparent p-[2px] text-ink-muted hover:text-ink-console"
                aria-label="Hapus pencarian"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="supabase-btn-green"
            onClick={() => {
              setError("");
              setModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Buat Organization</span>
          </button>
        </div>

        {isPending ? (
          <div
            className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-[16px]"
            aria-label="Memuat Organization"
          >
            {[1, 2].map((n) => (
              <div
                key={n}
                className="flex min-h-[70px] items-center gap-[12px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[16px] py-[16px]"
                aria-hidden="true"
              >
                <div className="h-9 w-9 animate-pulse rounded-control-sm bg-[var(--color-surface-raised)]" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-32 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                  <div className="h-3 w-20 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredOrgs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] px-[24px] py-[56px] text-center">
            {search ? (
              <>
                <p className="m-0 text-[13px] text-ink-muted">
                  Tidak ada Organization yang cocok dengan &ldquo;{search}&rdquo;.
                </p>
                <button
                  type="button"
                  className={spacedSecondaryButtonClass}
                  onClick={() => setSearch("")}
                >
                  Hapus pencarian
                </button>
              </>
            ) : (
              <>
                <p className="m-0 text-[14px] font-medium text-ink-console">
                  Belum ada Organization
                </p>
                <p className="mt-[4px] mb-0 text-[13px] leading-[1.5] text-ink-muted">
                  Buat Organization pertama untuk mulai menjalankan Project dan Database Postgres
                  terkelola.
                </p>
                <button
                  type="button"
                  className="supabase-btn-green mt-[16px]"
                  onClick={() => setModalOpen(true)}
                >
                  <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                  <span>Buat Organization</span>
                </button>
              </>
            )}
          </div>
        ) : (
          <div
            ref={gridRef}
            className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-[16px]"
          >
            {filteredOrgs.map((org) => {
              const isSwitching = switchingId === org.id;
              return (
                <button
                  key={org.id}
                  type="button"
                  className="org-card flex w-full cursor-pointer items-center gap-[12px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[16px] py-[16px] text-left transition-colors hover:border-[#3e443e] hover:bg-[var(--color-surface-raised)]"
                  onClick={() => void handleSelectOrg(org.id)}
                  disabled={Boolean(switchingId)}
                  title={`Buka ${org.name}`}
                >
                  <OrgHexIcon />
                  <div className="flex min-w-0 flex-col gap-[2px]">
                    <span className="truncate text-[14px] font-medium text-ink">{org.name}</span>
                    <span className="text-[12px] text-ink-muted">Paket Free</span>
                  </div>
                  {isSwitching && (
                    <Loader2
                      className="ml-auto h-4 w-4 animate-spin text-accent"
                      strokeWidth={1.5}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal New Organization */}
      {modalOpen && (
        <ModalDialog labelledBy="modal-title" onClose={() => setModalOpen(false)}>
          <div className="supabase-modal-header flex items-center justify-between px-[20px] py-[16px]">
            <h2 id="modal-title">Buat Organization baru</h2>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setModalOpen(false)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <form onSubmit={handleCreateOrg}>
            <div className="supabase-modal-body">
              <p className="mb-[16px] text-[13px] leading-[1.5] text-ink-muted">
                Organization menggabungkan Project, Member tim, dan Database dalam satu ruang kerja.
              </p>

              <label
                htmlFor="modal-org-name"
                className="mb-[6px] block text-[13px] font-medium text-ink-console"
              >
                Nama Organization
              </label>
              <input
                id="modal-org-name"
                type="text"
                required
                placeholder="mis. Acme Corp"
                maxLength={80}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="supabase-modal-input h-[38px] w-full rounded-control bg-[var(--color-console)] px-[12px] py-0 text-ink outline-none"
                autoFocus
              />

              {error && (
                <p className="mt-[8px] mb-0 text-[12px] text-[var(--color-danger)]">{error}</p>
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
              <button
                type="submit"
                className="supabase-btn-green"
                disabled={busy || !orgName.trim()}
              >
                {busy ? "Membuat…" : "Buat Organization"}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
