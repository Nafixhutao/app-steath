"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Users,
  Plus,
  Search,
  Mail,
  Shield,
  Crown,
  Copy,
  Check,
  Trash2,
  X,
  Loader2,
  LogOut,
  AlertTriangle,
  ChevronDown,
} from "lucide-react";
import {
  authClient,
  useActiveOrganization,
  useActiveMember,
  useListOrganizations,
} from "@/lib/auth-client";
import { getError } from "@/lib/resource";
import { getInitials } from "@/components/identity";
import { useToast } from "@/components/toast-context";
import { ModalDialog } from "@/components/supabase-modal";

import {
  compactSecondaryButtonClass,
  dangerButtonClass,
  dangerSecondaryButtonClass,
  filterSelectClass,
  modalCloseClass,
  secondaryButtonClass,
  serviceDeleteButtonClass,
} from "@/components/ui-classes";

export const membersTableClass = [
  "members-table w-full min-w-[640px] text-left align-middle text-[13px] [&_th]:px-[16px] [&_th]:py-[10px]",
  "[&_th]:bg-[var(--color-surface)] [&_th]:text-ink-muted [&_th]:font-normal [&_th]:text-[12px]",
  "[&_th]:border-b [&_th]:border-[var(--color-border)] [&_td]:px-[16px]",
  "[&_td]:py-[12px] [&_td]:border-b [&_td]:border-[var(--color-border)] [&_td]:text-ink-console",
  "[&_tr:last-child>td]:border-b-0 [&_tr:hover>td]:bg-[rgba(255,255,255,0.02)]",
].join(" ");

type MemberRow = {
  id: string;
  userId: string;
  role: string;
  createdAt: string | Date;
  user: { id: string; name: string; email: string; image?: string | null };
};

type InvitationRow = {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string | Date;
};

type InviteRole = "member" | "admin";

function roleLabel(value: string) {
  return value
    .split(",")
    .map((role) => role.trim())
    .filter(Boolean)
    .map((role) => role.charAt(0).toUpperCase() + role.slice(1))
    .join(", ");
}

export default function MembersPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { data: organization } = useActiveOrganization();
  const { data: activeMember } = useActiveMember();
  const { data: organizations } = useListOrganizations();

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [invitations, setInvitations] = useState<InvitationRow[]>([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);

  // Invite Modal State
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<InviteRole>("member");
  const [inviteUrl, setInviteUrl] = useState("");
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Remove Modal State
  const [removeTarget, setRemoveTarget] = useState<MemberRow | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const organizationId = organization?.id;
  // Better Auth can store more than one role per member as a comma-separated
  // string, so membership checks must look at the parsed set, not the raw value.
  const activeRoles = activeMember?.role.split(",").map((role) => role.trim()) ?? [];
  const canManage = activeRoles.includes("owner") || activeRoles.includes("admin");
  const organizationName =
    organizations?.find((item) => item.id === organizationId)?.name ?? "Organization ini";
  const canRemoveMembers = activeRoles.includes("owner");

  const refreshTicket = useRef(0);

  async function refresh() {
    const ticket = ++refreshTicket.current;
    if (!organizationId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [memberResult, invitationResult] = await Promise.all([
        authClient.organization.listMembers({ query: { organizationId } }),
        canManage
          ? authClient.organization.listInvitations({ query: { organizationId } })
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (ticket !== refreshTicket.current) return;

      if (memberResult.error) {
        setError(memberResult.error.message ?? "Gagal memuat Member. Coba lagi.");
        setLoading(false);
        return;
      }

      setMembers((memberResult.data?.members ?? []) as unknown as MemberRow[]);

      if (invitationResult.data) {
        const result = invitationResult.data as unknown;
        const all = Array.isArray(result)
          ? (result as InvitationRow[])
          : ((result as { invitations?: InvitationRow[] }).invitations ?? []);
        const now = Date.now();
        setInvitations(
          all.filter(
            (invitation) =>
              invitation.status === "pending" && new Date(invitation.expiresAt).getTime() > now,
          ),
        );
      }
    } catch (cause) {
      if (ticket === refreshTicket.current) setError(getError(cause));
    } finally {
      if (ticket === refreshTicket.current) setLoading(false);
    }
  }

  useEffect(() => {
    void Promise.resolve().then(refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, canManage]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((member) => {
      // Role filters match any of a member's comma-separated roles.
      if (
        roleFilter !== "all" &&
        !member.role.split(",").some((role) => role.trim() === roleFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        member.user.name.toLowerCase().includes(q) || member.user.email.toLowerCase().includes(q)
      );
    });
  }, [members, roleFilter, search]);

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organizationId) return;
    setBusy(true);
    setError("");
    try {
      const result = await authClient.organization.inviteMember({
        email: email.trim(),
        role: inviteRole as "member" | "admin",
        organizationId,
      });

      if (result.error) throw result.error;
      const invitation = result.data as { id: string };
      const generatedUrl = `${window.location.origin}/invite/${invitation.id}`;
      setInviteUrl(generatedUrl);
      setEmail("");
      toast.success("Undangan dibuat", "Bagikan tautan ke Member tim.");
      await refresh();
    } catch (cause) {
      setError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  function copyInvite() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(inviteUrl).then(() => {
        setCopiedInvite(true);
        toast.success("Tersalin", inviteUrl);
        setTimeout(() => setCopiedInvite(false), 2000);
      });
    }
  }

  async function changeRole(memberId: string, role: string) {
    if (!organizationId) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/organizations/members/${encodeURIComponent(memberId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (!response.ok) {
        const result = (await response.json()) as { error?: { message?: string } };
        setError(result.error?.message ?? "Gagal memperbarui Role. Coba lagi.");
      } else {
        toast.success("Role diperbarui", `Role Member diubah ke ${role}.`);
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember() {
    if (!removeTarget) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/organizations/members/${encodeURIComponent(removeTarget.id)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        const result = (await response.json()) as { error?: { message?: string } };
        setError(result.error?.message ?? "Gagal mencabut akses Member. Coba lagi.");
      } else {
        toast.success("Akses dicabut", `${removeTarget.user.email} dikeluarkan dari Organization.`);
        setRemoveTarget(null);
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function cancelInvitation(invitationId: string) {
    setBusy(true);
    try {
      const result = await authClient.organization.cancelInvitation({ invitationId });
      if (result.error) {
        setError(result.error.message ?? "Gagal mencabut undangan. Coba lagi.");
      } else {
        toast.success("Undangan dicabut", "Tautan undangan sudah tidak berlaku.");
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function leaveOrganization() {
    if (!window.confirm(`Keluar dari ${organizationName}? Akses ke semua resource akan hilang.`)) {
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/organizations/leave", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId }),
      });
      const result = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setError(result.error?.message ?? "Gagal keluar dari Organization. Coba lagi.");
      } else {
        toast.success("Keluar dari Organization", `Akses ke ${organizationName} sudah dilepas.`);
        router.push("/dashboard/organizations");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] px-[32px] pb-[64px] pt-[32px] [@media(max-width:720px)]:px-[20px] [@media(max-width:720px)]:pb-[48px] [@media(max-width:720px)]:pt-[24px]">
      <header className="mb-[24px] flex flex-wrap items-end justify-between gap-[16px]">
        <div className="min-w-0">
          <h1 className="m-0 text-[24px]! font-semibold! tracking-[-0.01em]! text-ink">Tim</h1>
          <p className="mt-[4px] text-[13px] leading-[1.4] text-ink-muted">
            Akses, undangan, dan Role di {organizationName}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-[8px]">
          {!activeRoles.includes("owner") && (
            <button
              type="button"
              className={dangerSecondaryButtonClass}
              onClick={() => void leaveOrganization()}
              disabled={busy}
            >
              <LogOut className="mr-[6px] h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Keluar</span>
            </button>
          )}

          {canManage && (
            <button
              type="button"
              className="supabase-btn-green"
              onClick={() => {
                setError("");
                setInviteUrl("");
                setInviteModalOpen(true);
              }}
            >
              <Plus className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Undang Member</span>
            </button>
          )}
        </div>
      </header>

      {error ? (
        <div
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] leading-[1.5] text-[var(--color-danger)]"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {/* Filter Toolbar */}
      <div className="mb-[20px] flex flex-wrap items-center justify-between gap-[12px]">
        <div className="relative w-[280px] max-w-full">
          <Search
            className="pointer-events-none absolute left-[12px] top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <input
            type="search"
            placeholder="Cari nama atau email"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Cari Member"
            className="members-search-input h-[34px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] py-0 pl-[36px] pr-[32px] text-[13px]! text-ink-console outline-none [transition:border-color_150ms] focus:border-[var(--color-accent)]"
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

        <div className="flex items-center gap-[12px]">
          <div className="relative">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className={filterSelectClass}
              aria-label="Filter Role"
            >
              <option value="all">Semua Role</option>
              <option value="owner">Owner</option>
              <option value="admin">Admin</option>
              <option value="member">Member</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-[8px] top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </div>

          <span className="whitespace-nowrap text-[12px] tabular-nums text-ink-muted">
            {filteredMembers.length} Member
          </span>
        </div>
      </div>

      {/* Members Table */}
      <div className="overflow-x-auto rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
        {loading ? (
          <div className="space-y-4 p-5" role="status" aria-label="Memuat Member">
            {[1, 2, 3].map((n) => (
              <div key={n} className="flex items-center gap-3" aria-hidden="true">
                <div className="h-9 w-9 flex-shrink-0 animate-pulse rounded-full bg-[var(--color-surface-raised)]" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 w-32 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                  <div className="h-3 w-48 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                </div>
                <div className="h-5 w-16 animate-pulse rounded bg-[var(--color-surface-raised)]" />
              </div>
            ))}
          </div>
        ) : filteredMembers.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-[20px] py-[48px] text-center">
            <Users
              className="mb-[8px] h-7 w-7 text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p className="m-0 text-[14px] font-medium text-ink">Tidak ada Member yang cocok</p>
            <p className="mt-[4px] text-[12.5px] text-ink-muted">
              {search
                ? "Ubah kata kunci pencarian."
                : "Undang orang untuk berkolaborasi di Project."}
            </p>
          </div>
        ) : (
          <table className={membersTableClass}>
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Role</th>
                <th scope="col">Bergabung</th>
                {canRemoveMembers ? (
                  <th scope="col" className="text-right">
                    Aksi
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {filteredMembers.map((member) => {
                const isCurrentUser = member.userId === activeMember?.userId;
                // Member rows can also carry comma-separated roles; an owner is
                // anyone whose role set includes "owner".
                const memberRoles = member.role.split(",").map((role) => role.trim());
                const isOwner = memberRoles.includes("owner");
                const isAdmin = memberRoles.includes("admin");

                return (
                  <tr key={member.id}>
                    <td>
                      <div className="flex items-center gap-[12px]">
                        <div
                          className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface-raised)] text-[12px] font-medium text-ink-console"
                          aria-hidden="true"
                        >
                          <span>{getInitials(member.user.name || member.user.email)}</span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-[8px]">
                            <span className="truncate text-[13px] font-medium text-ink">
                              {member.user.name}
                            </span>
                            {isCurrentUser && (
                              <span className="rounded-control-sm border border-[var(--color-border)] px-[5px] py-[1px] text-[10.5px] font-medium text-ink-muted">
                                Anda
                              </span>
                            )}
                          </div>
                          <span
                            className="block truncate font-mono text-[11.5px] text-ink-muted"
                            title={member.user.email}
                          >
                            {member.user.email}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td>
                      {activeRoles.includes("owner") && !isOwner ? (
                        <select
                          aria-label={`Role untuk ${member.user.email}`}
                          value={member.role}
                          disabled={busy}
                          onChange={(e) => void changeRole(member.id, e.target.value)}
                          className="h-[34px] cursor-pointer rounded-control-sm border border-[var(--color-border)] bg-[var(--color-surface)] px-[8px] py-0 text-[12px] text-ink-console outline-none focus:border-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                      ) : (
                        <span className="members-role-badge inline-flex items-center gap-[5px] text-[12px] text-ink-console">
                          {isOwner && (
                            <Crown
                              className="h-3 w-3 text-ink-muted"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          )}
                          {isAdmin && (
                            <Shield
                              className="h-3 w-3 text-ink-muted"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          )}
                          <span>{roleLabel(member.role)}</span>
                        </span>
                      )}
                    </td>

                    <td>
                      <span className="whitespace-nowrap text-[12px] tabular-nums text-ink-muted">
                        {new Date(member.createdAt).toLocaleDateString(undefined, {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                        })}
                      </span>
                    </td>

                    {canRemoveMembers && (
                      <td className="text-right">
                        {!isCurrentUser && !isOwner && (
                          <button
                            type="button"
                            className={`${serviceDeleteButtonClass} disabled:cursor-not-allowed disabled:opacity-45`}
                            disabled={busy}
                            onClick={() => setRemoveTarget(member)}
                            title={`Cabut akses ${member.user.name || member.user.email}`}
                            aria-label={`Cabut akses ${member.user.name || member.user.email}`}
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pending Invitations Section */}
      {canManage && invitations.length > 0 && (
        <div className="mt-[32px] space-y-[12px]">
          <div className="flex items-center gap-[8px]">
            <span
              className="h-[6px] w-[6px] flex-none rounded-full bg-[var(--color-warning)]"
              aria-hidden="true"
            />
            <h2 className="text-[13px] font-medium text-ink-console">Undangan menunggu</h2>
            <span className="text-[11.5px] tabular-nums text-ink-muted">{invitations.length}</span>
          </div>

          <div className="overflow-x-auto rounded-card border border-[var(--color-border)] bg-[var(--color-surface)]">
            <table className={membersTableClass}>
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Kedaluwarsa</th>
                  <th scope="col" className="text-right">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody>
                {invitations.map((invitation) => (
                  <tr key={invitation.id}>
                    <td>
                      <div className="flex items-center gap-[8px]">
                        <Mail
                          className="h-3.5 w-3.5 text-ink-muted"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span className="font-mono text-[12px] text-ink-console">
                          {invitation.email}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="members-role-badge inline-flex items-center rounded-control-sm border border-[var(--color-border)] px-[6px] py-[1px] text-[11.5px] text-ink-muted">
                        {roleLabel(invitation.role)}
                      </span>
                    </td>
                    <td>
                      <span className="whitespace-nowrap text-[12px] tabular-nums text-ink-muted">
                        {new Date(invitation.expiresAt).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </span>
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        className={`${compactSecondaryButtonClass} text-[var(--color-danger)]! hover:text-[var(--color-danger)]!`}
                        disabled={busy}
                        onClick={() => void cancelInvitation(invitation.id)}
                      >
                        Cabut
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Invite Member */}
      {inviteModalOpen && (
        <ModalDialog labelledBy="invite-modal-title" onClose={() => setInviteModalOpen(false)}>
          <div className="supabase-modal-header flex items-center justify-between px-[20px] py-[16px]">
            <div className="flex items-center gap-[8px]">
              <Mail className="h-4 w-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
              <h2 id="invite-modal-title">Undang Member</h2>
            </div>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setInviteModalOpen(false)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          {inviteUrl ? (
            <div className="supabase-modal-body space-y-4">
              <div className="rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[14px] py-[12px] text-[12.5px] leading-[1.5] text-ink-console">
                Tautan undangan dibuat. Bagikan tautan ini ke calon Member untuk bergabung ke{" "}
                {organizationName}.
              </div>

              <div>
                <label
                  htmlFor="invitation-link-input"
                  className="mb-[6px] block text-[12px]! text-ink-muted!"
                >
                  Tautan undangan
                </label>
                <div className="flex items-center gap-[8px]">
                  <input
                    id="invitation-link-input"
                    readOnly
                    value={inviteUrl}
                    className="supabase-modal-input h-[36px] w-full select-all rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] py-0 font-mono text-ink-console outline-none [transition:border-color_150ms] focus:border-[var(--color-accent)]"
                  />
                  <button
                    type="button"
                    className="supabase-btn-green flex-shrink-0"
                    onClick={copyInvite}
                  >
                    {copiedInvite ? (
                      <>
                        <Check className="mr-[6px] h-3.5 w-3.5" strokeWidth={1.5} />
                        Tersalin
                      </>
                    ) : (
                      <>
                        <Copy className="mr-[6px] h-3.5 w-3.5" strokeWidth={1.5} />
                        Salin
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="supabase-modal-footer">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => {
                    setInviteUrl("");
                    setInviteModalOpen(false);
                  }}
                >
                  Tutup
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={invite}>
              <div className="supabase-modal-body space-y-4">
                <div>
                  <label
                    htmlFor="invite-email-input"
                    className="mb-[6px] block text-[12px]! text-ink-muted!"
                  >
                    Email
                  </label>
                  <input
                    id="invite-email-input"
                    type="email"
                    required
                    placeholder="nama@perusahaan.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="supabase-modal-input h-[36px]! w-full rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[12px] py-0 text-[13px]! text-ink-console outline-none [transition:border-color_150ms] focus:border-[var(--color-accent)] focus:[box-shadow:none]!"
                    autoFocus
                  />
                </div>

                <div>
                  <label
                    htmlFor="invite-role-select"
                    className="mb-[6px] block text-[12px]! text-ink-muted!"
                  >
                    Role di Organization
                  </label>
                  <select
                    id="invite-role-select"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as InviteRole)}
                    className="supabase-modal-input h-[36px] w-full cursor-pointer rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[10px] py-0 text-ink-console outline-none [transition:border-color_150ms] focus:border-[var(--color-accent)]"
                  >
                    <option value="member">
                      Member - dapat melihat resource dan memicu Deployment
                    </option>
                    {activeRoles.includes("owner") && (
                      <option value="admin">
                        Admin - akses penuh untuk mengelola resource dan mengundang Member
                      </option>
                    )}
                  </select>
                </div>
              </div>

              <div className="supabase-modal-footer">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => setInviteModalOpen(false)}
                  disabled={busy}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="supabase-btn-green"
                  disabled={busy || !email.trim()}
                >
                  {busy ? (
                    <>
                      <Loader2 className="mr-[6px] h-3.5 w-3.5 animate-spin" />
                      Membuat tautan
                    </>
                  ) : (
                    "Buat tautan undangan"
                  )}
                </button>
              </div>
            </form>
          )}
        </ModalDialog>
      )}

      {/* Modal: Remove Member Confirmation */}
      {removeTarget && (
        <ModalDialog labelledBy="remove-member-dialog-title" onClose={() => setRemoveTarget(null)}>
          <div className="supabase-modal-header flex items-center justify-between px-[20px] py-[16px]">
            <div className="flex items-center gap-[8px]">
              <AlertTriangle
                className="h-4 w-4 text-[var(--color-danger)]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <h2 id="remove-member-dialog-title">Cabut akses Member</h2>
            </div>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setRemoveTarget(null)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <div className="supabase-modal-body space-y-3">
            <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
              Cabut akses{" "}
              <strong className="font-medium text-ink-console">
                {removeTarget.user.name || removeTarget.user.email}
              </strong>{" "}
              dari <strong className="font-medium text-ink-console">{organizationName}</strong>?
            </p>
            <p className="m-0 text-[12.5px] leading-[1.55] text-ink-muted">
              Akses ke semua Project, Service, Database, dan environment di Organization ini
              langsung dicabut.
            </p>
          </div>

          <div className="supabase-modal-footer">
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => setRemoveTarget(null)}
              disabled={busy}
            >
              Batal
            </button>
            <button
              type="button"
              className={dangerButtonClass}
              disabled={busy}
              onClick={() => void handleRemoveMember()}
            >
              {busy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Mencabut akses
                </>
              ) : (
                "Cabut akses"
              )}
            </button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
