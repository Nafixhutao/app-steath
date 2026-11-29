"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Building2,
  Check,
  ChevronsUpDown,
  HelpCircle,
  LogOut,
  Menu,
  Search,
  Settings,
} from "lucide-react";
import {
  authClient,
  signOut,
  useActiveOrganization,
  useListOrganizations,
  useSession,
} from "@/lib/auth-client";
import { getInitials, resolveActiveOrganization } from "@/components/identity";
import { UserAvatar } from "@/components/user-avatar";
import { useToast } from "@/components/toast-context";

export const orgDropdownButtonClass = [
  "[@media(max-width:380px)]:gap-[6px] [@media(max-width:380px)]:p-[4px]",
  "flex items-center gap-[6px] px-[6px] py-[4px] rounded-control border border-transparent",
  "bg-transparent text-[13px] font-medium text-ink-console cursor-pointer",
  "transition-colors hover:bg-[rgba(255,255,255,0.04)]",
].join(" ");

export const searchButtonClass = [
  "[@media(max-width:1023px)]:w-[32px] [@media(max-width:1023px)]:h-[32px] [@media(max-width:1023px)]:p-0 [@media(max-width:1023px)]:justify-center",
  "flex items-center gap-[8px] h-[32px] px-[10px] rounded-control border",
  "border-[var(--color-border)] bg-[var(--color-surface)] text-[13px] text-ink-muted cursor-pointer",
  "transition-colors hover:border-[#3e443e] hover:text-ink-console",
].join(" ");

export const avatarButtonClass = [
  "relative flex items-center justify-center rounded-full border-0 bg-transparent p-0 cursor-pointer",
  "outline-none focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-2",
].join(" ");

export const dropdownUserHeaderClass = [
  "flex min-w-0 items-center gap-[9px] px-[8px] pt-[6px] pb-[8px]",
  "[&_strong]:block [&_strong]:overflow-hidden [&_strong]:text-ellipsis [&_strong]:whitespace-nowrap [&_strong]:text-[13px]",
  "[&_strong]:text-ink-console [&_small]:block [&_small]:overflow-hidden [&_small]:text-ellipsis",
  "[&_small]:whitespace-nowrap [&_small]:text-[11.5px] [&_small]:text-ink-muted",
].join(" ");

export const topbarIconButtonClass = [
  "[@media(max-width:1023px)]:hidden flex items-center justify-center relative w-[32px] h-[32px]",
  "rounded-control border-0 bg-transparent text-ink-muted cursor-pointer transition-colors",
  "hover:bg-[rgba(255,255,255,0.05)] hover:text-ink-console",
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-2",
].join(" ");

export const dropdownItemClass = [
  "flex w-full items-center gap-[8px] rounded-control-sm border-0 bg-transparent px-[8px] py-[7px]",
  "text-left text-[13px] text-ink-console no-underline cursor-pointer transition-colors",
  "hover:bg-[rgba(255,255,255,0.05)]",
].join(" ");

export function SupabaseTopbar({ onOpenSearch }: { onOpenSearch?: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const { data: session } = useSession();
  const { data: selectedOrg } = useActiveOrganization();
  const { data: organizations } = useListOrganizations();
  const activeOrg = resolveActiveOrganization(organizations, selectedOrg?.id);

  const isOrgsPage = pathname === "/dashboard/organizations";
  const [orgDropdownOpen, setOrgDropdownOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const orgMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (orgMenuRef.current && !orgMenuRef.current.contains(event.target as Node)) {
        setOrgDropdownOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserDropdownOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOrgDropdownOpen(false);
        setUserDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  async function handleSelectOrg(orgId: string) {
    setOrgDropdownOpen(false);
    const result = await authClient.organization.setActive({ organizationId: orgId });
    if (result.error) {
      toast.error("Tidak bisa mengganti Organization", result.error.message ?? "Coba lagi.");
      return;
    }
    router.push("/dashboard/projects");
  }

  const user = session?.user;
  const userName = user?.name || user?.email || "Pengguna";

  return (
    <header
      className="sticky top-0 z-[60] flex h-[52px] w-full shrink-0 select-none items-center justify-between border-b border-[var(--color-border)] bg-console px-[16px] [@media(max-width:1023px)]:h-[56px] [@media(max-width:1023px)]:gap-[8px] [@media(max-width:1023px)]:px-[10px]"
      aria-label="Header utama"
    >
      <div className="flex min-w-0 items-center gap-[10px]">
        <button
          type="button"
          className="hidden h-[32px] w-[32px] items-center justify-center rounded-control border-0 bg-transparent text-ink-console cursor-pointer hover:bg-[rgba(255,255,255,0.05)] [@media(max-width:1023px)]:inline-flex"
          onClick={() => window.dispatchEvent(new Event("stealth:open-mobile-nav"))}
          aria-label="Buka navigasi"
        >
          <Menu className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
        </button>
        <Link
          href="/dashboard/projects"
          className="flex h-[32px] w-[32px] items-center justify-center rounded-control transition-opacity hover:opacity-80"
          title="Stealth"
          aria-label="Stealth"
        >
          <Image
            src="/stealth-cat.png"
            alt=""
            width={22}
            height={22}
            priority
            className="h-[22px] w-[22px] object-contain"
          />
        </Link>
        <span className="text-[14px] text-[#3f453f]" aria-hidden="true">
          /
        </span>

        {isOrgsPage ? (
          <span className="text-[13.5px] font-medium text-ink-console">Organization</span>
        ) : (
          <div className="relative min-w-0" ref={orgMenuRef}>
            <button
              type="button"
              className={orgDropdownButtonClass}
              onClick={() => setOrgDropdownOpen((prev) => !prev)}
              aria-expanded={orgDropdownOpen}
              aria-haspopup="menu"
            >
              <span className="flex h-[20px] w-[20px] flex-none items-center justify-center rounded-control-sm border border-[var(--color-border)] bg-[var(--color-surface-raised)] text-[9.5px] font-semibold text-ink-console">
                {activeOrg?.name ? getInitials(activeOrg.name) : <Building2 size={12} />}
              </span>
              <span className="max-w-[140px] overflow-hidden text-ellipsis whitespace-nowrap [@media(max-width:1023px)]:max-w-[96px] [@media(max-width:380px)]:max-w-[64px]">
                {activeOrg?.name ?? "Pilih Organization"}
              </span>
              <span className="rounded-control-sm border border-[var(--color-border)] px-[5px] py-[1px] text-[10.5px] font-normal text-ink-muted">
                Free
              </span>
              <ChevronsUpDown
                className="h-3.5 w-3.5 text-ink-muted"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </button>

            {orgDropdownOpen && (
              <div
                className="absolute left-0 top-[calc(100%+6px)] z-[70] min-w-[240px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[6px] shadow-[0_12px_32px_rgba(0,0,0,0.4)]"
                role="menu"
              >
                <div className="px-[8px] pb-[4px] pt-[6px] text-[11.5px] text-ink-muted">
                  Organization Anda
                </div>
                <div className="flex flex-col gap-[2px]">
                  {organizations?.map((org) => {
                    const isActive = org.id === activeOrg?.id;
                    return (
                      <button
                        key={org.id}
                        type="button"
                        className={`flex w-full items-center gap-[8px] rounded-control-sm border-0 bg-transparent px-[8px] py-[7px] text-left text-[13px] no-underline cursor-pointer transition-colors hover:bg-[rgba(255,255,255,0.05)] ${isActive ? "bg-[rgba(255,255,255,0.06)] font-medium" : ""}`}
                        onClick={() => void handleSelectOrg(org.id)}
                        role="menuitem"
                      >
                        <span className="flex h-[18px] w-[18px] flex-none items-center justify-center rounded-control-sm bg-[var(--color-surface-raised)] text-[9.5px] font-semibold">
                          {getInitials(org.name)}
                        </span>
                        <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                          {org.name}
                        </span>
                        {isActive && (
                          <Check
                            className="h-4 w-4 text-accent"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="my-[6px] h-px bg-[var(--color-border)]" />
                <Link
                  href="/dashboard/organizations"
                  className={dropdownItemClass}
                  onClick={() => setOrgDropdownOpen(false)}
                >
                  <Building2
                    className="h-4 w-4 text-ink-muted"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>Semua Organization</span>
                </Link>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-[10px] [@media(max-width:1023px)]:gap-[6px]">
        <a
          href="https://github.com/Nafixhutao/app-steath/issues"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden px-[6px] py-[4px] text-[13px] text-ink-muted no-underline transition-colors hover:text-ink-console [@media(min-width:1024px)]:inline"
        >
          Masukan
        </a>

        <button
          type="button"
          className={searchButtonClass}
          onClick={onOpenSearch}
          aria-label="Cari atau lompat (Ctrl+K)"
        >
          <Search className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          <span className="hidden text-[12px] [@media(min-width:1024px)]:inline">Cari</span>
          <kbd className="hidden rounded-control-sm border border-[var(--color-border)] bg-[var(--color-console)] px-[5px] py-[1px] text-[10.5px] text-ink-muted [@media(min-width:1024px)]:inline">
            Ctrl K
          </kbd>
        </button>

        <a
          href="https://docs.nazxf.my.id"
          target="_blank"
          rel="noopener noreferrer"
          className={topbarIconButtonClass}
          title="Bantuan & Dokumentasi"
          aria-label="Bantuan & Dokumentasi"
        >
          <HelpCircle className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </a>

        <button
          type="button"
          className={topbarIconButtonClass}
          title="Notifikasi"
          aria-label="Notifikasi"
          onClick={() => {
            toast.info("Notifikasi", "Semua Service berjalan normal. Tidak ada notifikasi baru.");
          }}
        >
          <Bell className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </button>

        <div className="relative" ref={userMenuRef}>
          <button
            type="button"
            className={avatarButtonClass}
            onClick={() => setUserDropdownOpen((prev) => !prev)}
            aria-expanded={userDropdownOpen}
            aria-haspopup="menu"
            aria-label="Menu akun"
          >
            <UserAvatar
              user={user}
              size={26}
              className="h-[26px] w-[26px] rounded-full border border-[var(--color-border)] object-cover"
              decorative
            />
          </button>

          {userDropdownOpen && (
            <div
              className="absolute right-0 top-[calc(100%+6px)] z-[70] min-w-[240px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[6px] shadow-[0_12px_32px_rgba(0,0,0,0.4)]"
              role="menu"
            >
              <div className={dropdownUserHeaderClass}>
                <UserAvatar user={user} size={32} />
                <div className="flex min-w-0 flex-col gap-[1px]">
                  <strong title={userName}>{userName}</strong>
                  <small title={user?.email ?? undefined}>
                    {user?.email ?? "Email belum diisi"}
                  </small>
                  {user?.username ? (
                    <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-[11px] text-ink-muted">
                      @{user.username}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="my-[6px] h-px bg-[var(--color-border)]" />
              <Link
                href="/dashboard/settings"
                className={dropdownItemClass}
                role="menuitem"
                onClick={() => setUserDropdownOpen(false)}
              >
                <Settings className="h-4 w-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
                <span>Pengaturan Organization</span>
              </Link>
              <button
                type="button"
                role="menuitem"
                className={`${dropdownItemClass} text-[var(--color-danger)]`}
                onClick={async () => {
                  setUserDropdownOpen(false);
                  await signOut();
                  router.replace("/login");
                }}
              >
                <LogOut className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                <span>Keluar</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
