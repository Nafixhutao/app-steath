"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import {
  Archive,
  Bot,
  Boxes,
  Check,
  ChevronDown,
  Container,
  Database,
  Gauge,
  Globe,
  LogOut,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { getAdminStatus } from "@/lib/admin-client";
import { authClient, signOut, useListOrganizations, useSession } from "@/lib/auth-client";
import {
  defaultOrganization,
  resolveActiveOrganization,
  defaultUser,
  getInitials,
  type OrganizationIdentity,
  type UserIdentity,
} from "./identity";
import { UserAvatar } from "./user-avatar";

type NavItem = { label: string; href: string; icon: LucideIcon };

const primaryItems: NavItem[] = [
  { label: "Project", href: "/dashboard/projects", icon: Boxes },
  { label: "AI Agent", href: "/dashboard/ai-agent", icon: Bot },
  { label: "Tim", href: "/dashboard/members", icon: Users },
  { label: "Service", href: "/dashboard/services", icon: Container },
  { label: "Database", href: "/dashboard/databases", icon: Database },
  { label: "Backup", href: "/dashboard/backups", icon: Archive },
  { label: "Domain", href: "/dashboard/domains", icon: Globe },
  { label: "Penggunaan", href: "/dashboard/usage", icon: Gauge },
];

const secondaryItems: NavItem[] = [
  { label: "Pengaturan Organization", href: "/dashboard/settings", icon: Settings },
];

const adminItems: NavItem[] = [{ label: "Admin Console", href: "/admin", icon: ShieldCheck }];

export function Sidebar({
  organization = defaultOrganization,
  user = defaultUser,
}: {
  organization?: OrganizationIdentity;
  user?: UserIdentity;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { data: session } = useSession();
  const { data: organizations, isPending: organizationsPending } = useListOrganizations();
  const reduceMotion = useReducedMotion() ?? false;

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [organizationSwitcherOpen, setOrganizationSwitcherOpen] = useState(false);
  const [createOrganizationOpen, setCreateOrganizationOpen] = useState(false);
  const [organizationName, setOrganizationName] = useState("");
  const [organizationError, setOrganizationError] = useState("");
  const [organizationBusy, setOrganizationBusy] = useState(false);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);

  useEffect(() => {
    const openMobileNav = () => setMobileOpen(true);
    window.addEventListener("stealth:open-mobile-nav", openMobileNav);
    return () => window.removeEventListener("stealth:open-mobile-nav", openMobileNav);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMobileOpen(false);
      setProfileOpen(false);
      setOrganizationSwitcherOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  useEffect(() => {
    let cancelled = false;
    getAdminStatus()
      .then((status) => {
        if (!cancelled) setIsPlatformAdmin(status.platformAdmin);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [session]);

  const activeOrganizationId = session?.session.activeOrganizationId;
  const activeOrganization = resolveActiveOrganization(organizations, activeOrganizationId);
  const sidebarOrganization: OrganizationIdentity = activeOrganization
    ? { name: activeOrganization.name }
    : organization;

  const closeOrganizationSwitcher = () => {
    setOrganizationSwitcherOpen(false);
    setCreateOrganizationOpen(false);
    setOrganizationError("");
  };

  const switchOrganization = async (organizationId: string) => {
    setOrganizationBusy(true);
    setOrganizationError("");
    const result = await authClient.organization.setActive({ organizationId });
    setOrganizationBusy(false);
    if (result.error) {
      setOrganizationError(result.error.message ?? "Tidak bisa mengganti Organization.");
      return;
    }
    closeOrganizationSwitcher();
    router.refresh();
  };

  const createOrganization = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = organizationName.trim();
    const slug = name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!name || !slug) {
      setOrganizationError("Masukkan nama Organization memakai huruf atau angka.");
      return;
    }

    setOrganizationBusy(true);
    setOrganizationError("");
    const result = await authClient.organization.create({
      name,
      slug: `${slug}-${crypto.randomUUID().slice(0, 8)}`,
    });
    setOrganizationBusy(false);
    if (result.error) {
      setOrganizationError(result.error.message ?? "Tidak bisa membuat Organization.");
      return;
    }
    setOrganizationName("");
    closeOrganizationSwitcher();
    router.refresh();
  };

  const isActive = (href: string) => pathname.startsWith(href);

  const renderNavRow = (item: NavItem, mobile: boolean) => {
    const Icon = item.icon;
    const active = isActive(item.href);
    const hideLabel = collapsed && !mobile;
    return (
      <Link
        key={item.href}
        href={item.href}
        title={hideLabel ? item.label : undefined}
        aria-current={active ? "page" : undefined}
        onClick={() => {
          setMobileOpen(false);
          setProfileOpen(false);
        }}
        className={[
          "relative flex h-[34px] flex-none items-center gap-[10px] rounded-control text-[13.5px] font-medium",
          "text-ink-muted no-underline transition-colors",
          "hover:bg-[rgba(255,255,255,0.04)] hover:text-ink-console",
          "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-1",
          hideLabel ? "w-[36px] mx-auto justify-center p-0" : "mx-[8px] px-[10px]",
          mobile ? "h-[40px]" : "",
          active ? "bg-[var(--color-surface)] text-ink" : "",
        ].join(" ")}
      >
        {active ? (
          <span
            className={`absolute left-0 top-[9px] bottom-[9px] w-[2px] rounded-full bg-accent ${hideLabel ? "hidden" : ""}`}
            aria-hidden="true"
          />
        ) : null}
        <Icon size={16} strokeWidth={1.5} className="flex-none" aria-hidden="true" />
        {hideLabel ? null : (
          <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
            {item.label}
          </span>
        )}
      </Link>
    );
  };

  const renderContent = (mobile = false) => {
    const hideLabels = collapsed && !mobile;

    return (
      <div
        className={[
          "flex h-full w-full min-w-0 flex-col overflow-hidden bg-console",
          mobile
            ? "mobile-sidebar-panel rounded-t-[16px] border border-b-0 border-[var(--color-border)]"
            : "border-r border-[var(--color-border)]",
        ].join(" ")}
      >
        <div className="relative flex h-[56px] shrink-0 items-center gap-[8px] px-[12px]">
          {!hideLabels || mobile ? (
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-[8px] rounded-control border-0 bg-transparent p-[4px] text-left text-[13.5px] font-medium text-ink-console cursor-pointer hover:bg-[rgba(255,255,255,0.04)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
              onClick={() => {
                setOrganizationSwitcherOpen((value) => !value);
                setCreateOrganizationOpen(false);
                setOrganizationError("");
              }}
              aria-label="Ganti Organization"
              aria-expanded={organizationSwitcherOpen}
              aria-haspopup="dialog"
              disabled={organizationsPending || organizationBusy}
            >
              <span
                className="inline-flex h-[24px] w-[24px] flex-none items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)] text-[10px] font-semibold text-ink-console"
                aria-hidden="true"
              >
                {getInitials(sidebarOrganization.name)}
              </span>
              <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                {sidebarOrganization.name}
              </span>
              <ChevronDown size={14} strokeWidth={1.5} className="flex-none text-ink-muted" />
            </button>
          ) : null}

          {mobile ? (
            <button
              type="button"
              className="inline-flex h-[32px] w-[32px] flex-none items-center justify-center rounded-control border-0 bg-transparent text-ink-muted hover:bg-[rgba(255,255,255,0.05)] hover:text-ink cursor-pointer"
              onClick={() => setMobileOpen(false)}
              aria-label="Tutup sidebar"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          ) : (
            <button
              type="button"
              className={[
                "inline-flex h-[32px] w-[32px] flex-none items-center justify-center rounded-control border-0 bg-transparent",
                "text-ink-muted hover:bg-[rgba(255,255,255,0.05)] hover:text-ink cursor-pointer",
                "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]",
                hideLabels ? "mx-auto" : "",
              ].join(" ")}
              aria-label={collapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
              title={collapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((value) => !value)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect
                  x="2"
                  y="3"
                  width="12"
                  height="10"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <rect
                  x={collapsed ? 4.4 : 8.6}
                  y="5.2"
                  width="3"
                  height="5.6"
                  rx="0.9"
                  fill="currentColor"
                />
              </svg>
            </button>
          )}

          {organizationSwitcherOpen && (!collapsed || mobile) ? (
            <div
              className="absolute left-[12px] top-[52px] z-[90] max-h-[min(70dvh,480px)] w-[min(264px,calc(100vw-32px))] overflow-y-auto rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[6px] shadow-[0_16px_40px_rgba(0,0,0,0.4)]"
              role="dialog"
              aria-label="Organization switcher"
            >
              <p className="m-0 px-[8px] pt-[6px] pb-[6px] text-[11.5px] text-ink-muted">
                Organization Anda
              </p>
              {organizations?.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="flex min-h-[34px] w-full items-center gap-[8px] rounded-control-sm border-0 bg-transparent px-[8px] py-[4px] text-left text-[13px] text-ink-console cursor-pointer hover:bg-[rgba(255,255,255,0.05)]"
                  aria-pressed={item.id === activeOrganizationId}
                  onClick={() => void switchOrganization(item.id)}
                  disabled={organizationBusy}
                >
                  <span
                    className="inline-flex h-[20px] w-[20px] flex-none items-center justify-center rounded-control-sm bg-[var(--color-surface-raised)] text-[10px] font-semibold text-ink-console"
                    aria-hidden="true"
                  >
                    {getInitials(item.name)}
                  </span>
                  <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                    {item.name}
                  </span>
                  {item.id === activeOrganizationId ? (
                    <Check size={14} strokeWidth={1.5} className="text-accent" aria-hidden="true" />
                  ) : null}
                </button>
              ))}
              {organizationError ? (
                <p className="m-[8px] text-[12px] leading-[1.4] text-[#ff9aa3]" role="alert">
                  {organizationError}
                </p>
              ) : null}
              {createOrganizationOpen ? (
                <form
                  className="grid gap-[7px] border-t border-[var(--color-border)] px-[8px] pb-[4px] pt-[10px]"
                  onSubmit={createOrganization}
                >
                  <label htmlFor={mobile ? "mobile-new-organization" : "new-organization"}>
                    Nama Organization
                  </label>
                  <input
                    className="h-[34px] w-full rounded-control-sm border border-[var(--color-border)] bg-[var(--color-console)] px-[8px] text-[13px] text-ink-console"
                    id={mobile ? "mobile-new-organization" : "new-organization"}
                    value={organizationName}
                    onChange={(event) => setOrganizationName(event.target.value)}
                    maxLength={80}
                    required
                  />
                  <div className="flex justify-end gap-[6px]">
                    <button
                      type="button"
                      className="min-h-[30px] rounded-control-sm border border-[var(--color-border)] bg-transparent px-[10px] text-[12px] text-ink-console cursor-pointer"
                      onClick={() => setCreateOrganizationOpen(false)}
                      disabled={organizationBusy}
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      className="min-h-[30px] rounded-control-sm border border-transparent bg-accent px-[10px] text-[12px] font-medium text-[#07130d] cursor-pointer"
                      disabled={organizationBusy}
                    >
                      {organizationBusy ? "Membuat…" : "Buat"}
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  className="mt-[4px] flex min-h-[34px] w-full items-center gap-[8px] rounded-control-sm border-0 border-t border-[var(--color-border)] bg-transparent px-[8px] py-[4px] text-left text-[13px] text-ink-console cursor-pointer hover:bg-[rgba(255,255,255,0.05)]"
                  onClick={() => {
                    setOrganizationError("");
                    setCreateOrganizationOpen(true);
                  }}
                >
                  <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> Organization baru
                </button>
              )}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className={[
            "flex h-[32px] items-center gap-[8px] rounded-control border border-[var(--color-border)] bg-[var(--color-surface)]",
            "text-[13px] text-ink-muted cursor-pointer hover:border-[#3e443e] hover:text-ink-console",
            "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-1",
            hideLabels ? "mx-auto w-[36px] justify-center p-0" : "mx-[8px] px-[8px]",
          ].join(" ")}
          onClick={() => window.dispatchEvent(new Event("stealth:open-search"))}
          aria-label="Cari"
        >
          <Search size={15} strokeWidth={1.5} className="flex-none" aria-hidden="true" />
          {hideLabels ? null : (
            <>
              <span className="min-w-0 flex-1 text-left">Cari</span>
              <kbd className="flex-none rounded-control-sm border border-[var(--color-border)] bg-[var(--color-console)] px-[5px] py-[1px] text-[10.5px] text-ink-muted">
                Ctrl K
              </kbd>
            </>
          )}
        </button>

        <nav
          className="mt-[10px] flex min-h-0 flex-1 flex-col gap-[2px] overflow-x-hidden overflow-y-auto pb-[8px]"
          aria-label="Navigasi utama"
        >
          {primaryItems.map((item) => renderNavRow(item, mobile))}
        </nav>

        <div className="shrink-0 border-t border-[var(--color-border)] py-[8px]">
          <nav className="flex flex-col gap-[2px]" aria-label="Navigasi Organization">
            {secondaryItems.map((item) => renderNavRow(item, mobile))}
            {isPlatformAdmin ? adminItems.map((item) => renderNavRow(item, mobile)) : null}
          </nav>
        </div>

        <div className="shrink-0 px-[8px] pb-[10px]">
          <div className="relative">
            {profileOpen && !mobile ? (
              <div
                className="absolute bottom-[calc(100%+6px)] left-0 z-[60] w-full rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[4px] shadow-[0_16px_40px_rgba(0,0,0,0.4)]"
                role="menu"
                aria-label="Menu pengguna"
              >
                <button
                  type="button"
                  className="flex h-[32px] w-full items-center gap-[8px] rounded-control-sm border-0 bg-transparent px-[8px] text-left text-[13px] text-ink-muted cursor-pointer hover:bg-[rgba(255,255,255,0.05)] hover:text-ink"
                  onClick={async () => {
                    await signOut();
                    router.replace("/");
                  }}
                >
                  <LogOut size={15} strokeWidth={1.5} aria-hidden="true" />
                  Keluar
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className={[
                "flex w-full items-center gap-[8px] rounded-control border-0 bg-transparent p-[4px] text-left",
                "text-ink-console cursor-pointer hover:bg-[rgba(255,255,255,0.04)]",
                "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]",
                hideLabels && !mobile ? "justify-center" : "",
              ].join(" ")}
              onClick={() => setProfileOpen((value) => !value)}
              aria-label={profileOpen ? "Tutup menu pengguna" : "Buka menu pengguna"}
              aria-haspopup="menu"
              aria-expanded={profileOpen}
            >
              <UserAvatar
                user={user}
                size={28}
                className="inline-flex h-[28px] w-[28px] flex-none items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface-raised)] text-[12px] font-semibold text-ink-console"
                decorative
              />
              {hideLabels && !mobile ? null : (
                <span className="flex min-w-0 flex-1 flex-col gap-[1px]">
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[13px] font-medium leading-[17px]">
                    {user.name}
                  </span>
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[11.5px] leading-[15px] text-ink-muted">
                    {user.role}
                  </span>
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <aside
        className={`relative z-50 hidden h-full flex-none flex-col bg-console [@media(min-width:1024px)]:flex ${collapsed ? "w-[56px]" : "w-[248px]"}`}
        aria-label="Navigasi utama"
      >
        {renderContent()}
      </aside>

      <AnimatePresence initial={false}>
        {mobileOpen ? (
          <motion.button
            type="button"
            className="fixed inset-0 z-[50] hidden border-0 bg-[rgba(0,0,0,0.5)] [@media(max-width:1023px)]:block"
            onClick={() => setMobileOpen(false)}
            aria-label="Tutup overlay sidebar"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.18 }}
          />
        ) : null}
        {mobileOpen ? (
          <motion.aside
            className="fixed inset-x-0 bottom-0 z-[60] hidden h-[min(82dvh,720px)] w-[min(100%,560px)] mx-auto overflow-hidden [@media(max-width:1023px)]:block"
            role="dialog"
            aria-modal="true"
            aria-label="Navigasi utama"
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            {renderContent(true)}
          </motion.aside>
        ) : null}
      </AnimatePresence>
    </>
  );
}
