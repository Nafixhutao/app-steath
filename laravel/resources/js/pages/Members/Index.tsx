import { Form, Head } from '@inertiajs/react';

import ConsoleShell, {
    roleLabel,
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface InvitationSummary {
    id: string;
    email: string;
    role: string;
    status: string;
    expiresAt: string;
    createdAt: string;
    inviterName: string;
}

interface MemberSummary {
    id: string;
    userId: string;
    role: string;
    createdAt: string;
    name: string;
    email: string;
}

function joined(value: string) {
    return new Date(value).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });
}

export default function MembersIndex({
    user,
    organization,
    member,
    members,
    invitations,
    can_manage,
    is_owner,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    members: MemberSummary[];
    invitations: InvitationSummary[];
    can_manage: boolean;
    is_owner: boolean;
}) {
    return (
        <>
            <Head title="Anggota" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Anggota"
                description={`${members.length} anggota di ${organization.name}`}
            >
                {can_manage && (
                    <section className="mb-6 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold text-zinc-300">Undang anggota</h2>
                        <p className="mt-1 text-[12.5px] text-zinc-500">
                            Undangan berlaku 7 hari. Email dikirim lewat konfigurasi mail platform; tautannya juga bisa
                            disalin dari daftar di bawah.
                        </p>
                        <Form
                            action="/dashboard/members/invite"
                            method="post"
                            className="mt-4 flex flex-wrap items-end gap-3"
                        >
                            {({ errors, processing }) => (
                                <>
                                    <label className="block">
                                        <span className="mb-1 block text-[12px] font-medium text-zinc-300">Email</span>
                                        <input
                                            name="email"
                                            type="email"
                                            required
                                            placeholder="teammate@example.com"
                                            className="h-[36px] w-[260px] rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100 outline-none focus:border-[#f6821f]"
                                        />
                                        {errors.email && (
                                            <span className="mt-1 block text-[11.5px] text-red-400">
                                                {errors.email}
                                            </span>
                                        )}
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-[12px] font-medium text-zinc-300">Role</span>
                                        <select
                                            name="role"
                                            defaultValue="member"
                                            className="h-[36px] rounded-md border border-white/10 bg-black/40 px-2 text-[13px] text-zinc-200 outline-none focus:border-[#f6821f]"
                                        >
                                            <option value="member">Member</option>
                                            <option value="admin">Admin</option>
                                        </select>
                                    </label>
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="h-[36px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                    >
                                        {processing ? 'Mengirim…' : 'Kirim undangan'}
                                    </button>
                                </>
                            )}
                        </Form>
                    </section>
                )}

                {invitations.length > 0 && (
                    <section className="mb-6 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                        <div className="border-b border-white/10 px-4 py-2.5 text-[11.5px] text-zinc-500">
                            Undangan menunggu
                        </div>
                        {invitations.map((invitation) => {
                            const link = `/invite/${invitation.id}`;
                            return (
                                <div
                                    key={invitation.id}
                                    className="flex flex-wrap items-center gap-3 border-b border-white/5 px-4 py-3 last:border-b-0"
                                >
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-zinc-100">{invitation.email}</p>
                                        <p className="text-[11.5px] text-zinc-500">
                                            {roleLabel(invitation.role)} · diundang {invitation.inviterName}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void navigator.clipboard.writeText(`${window.location.origin}${link}`)
                                        }
                                        className="rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-100"
                                    >
                                        Salin tautan
                                    </button>
                                    {can_manage && (
                                        <Form
                                            action={`/dashboard/members/invitations/${invitation.id}`}
                                            method="delete"
                                        >
                                            {({ processing }) => (
                                                <button
                                                    type="submit"
                                                    disabled={processing}
                                                    className="rounded-md border border-red-500/25 px-2.5 py-1 text-[11.5px] text-red-300 transition hover:bg-red-500/10 disabled:opacity-50"
                                                >
                                                    Batalkan
                                                </button>
                                            )}
                                        </Form>
                                    )}
                                </div>
                            );
                        })}
                    </section>
                )}

                <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    {members.map((entry) => {
                        const isOwner = entry.role.split(',').some((r) => r.trim() === 'owner');
                        const isSelf = entry.userId === user.id;

                        return (
                            <div
                                key={entry.id}
                                className="flex flex-wrap items-center gap-3 border-b border-white/5 px-4 py-3 last:border-b-0"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-medium text-zinc-100">
                                        {entry.name}
                                        {isSelf && <span className="ml-2 text-[11px] text-zinc-500">(Anda)</span>}
                                    </p>
                                    <p className="truncate text-[11.5px] text-zinc-500">{entry.email}</p>
                                </div>

                                <span className="text-[11.5px] text-zinc-500 tabular-nums">
                                    {joined(entry.createdAt)}
                                </span>

                                {can_manage && !isOwner ? (
                                    <Form
                                        action={`/dashboard/members/${entry.id}`}
                                        method="patch"
                                        className="flex items-center gap-2"
                                    >
                                        {({ processing }) => (
                                            <>
                                                <select
                                                    name="role"
                                                    defaultValue={entry.role}
                                                    className="h-[30px] rounded-md border border-white/10 bg-black/40 px-2 text-[12px] text-zinc-200 outline-none focus:border-[#f6821f]"
                                                >
                                                    <option value="admin">Admin</option>
                                                    <option value="member">Member</option>
                                                </select>
                                                <button
                                                    type="submit"
                                                    disabled={processing}
                                                    className="rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-400 transition hover:text-zinc-100 disabled:opacity-50"
                                                >
                                                    Simpan
                                                </button>
                                            </>
                                        )}
                                    </Form>
                                ) : (
                                    <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-[11.5px] text-zinc-400">
                                        {roleLabel(entry.role)}
                                    </span>
                                )}

                                {is_owner && !isOwner && !isSelf && (
                                    <Form action={`/dashboard/members/${entry.id}`} method="delete" className="inline">
                                        {({ processing }) => (
                                            <button
                                                type="submit"
                                                disabled={processing}
                                                className="rounded-md border border-red-500/25 px-2.5 py-1 text-[11.5px] text-red-300 transition hover:bg-red-500/10 disabled:opacity-50"
                                            >
                                                Keluarkan
                                            </button>
                                        )}
                                    </Form>
                                )}
                            </div>
                        );
                    })}
                </section>

                <p className="mt-4 text-[12px] text-zinc-500">
                    Undangan anggota lewat email belum tersedia di console ini; anggota bisa ditambahkan lewat basis
                    data sampai alur undangan diporting.
                </p>
            </ConsoleShell>
        </>
    );
}
