import { Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    roleLabel,
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { ConfirmModal, inputClass } from '../../components/ui';
import { useToast } from '../../components/toast';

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
    const [cancelling, setCancelling] = useState<InvitationSummary | null>(null);
    const [removing, setRemoving] = useState<MemberSummary | null>(null);
    const toast = useToast();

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
                    <section className="mb-6 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <h2 className="text-[13px] font-semibold text-kumo-default">Undang anggota</h2>
                        <p className="mt-1 text-[12.5px] text-kumo-subtle">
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
                                        <span className="mb-1 block text-[12px] font-medium text-kumo-default">
                                            Email
                                        </span>
                                        <input
                                            name="email"
                                            type="email"
                                            required
                                            placeholder="teammate@example.com"
                                            aria-invalid={errors.email ? true : undefined}
                                            aria-describedby={errors.email ? 'invite-email-error' : undefined}
                                            className={`${inputClass} w-[260px]`}
                                        />
                                        {errors.email && (
                                            <span
                                                id="invite-email-error"
                                                className="mt-1 block text-[11.5px] text-kumo-danger"
                                            >
                                                {errors.email}
                                            </span>
                                        )}
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-[12px] font-medium text-kumo-default">
                                            Role
                                        </span>
                                        <select name="role" defaultValue="member" className={inputClass}>
                                            <option value="member">Member</option>
                                            <option value="admin">Admin</option>
                                        </select>
                                    </label>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Mengirim…' : 'Kirim undangan'}
                                    </Button>
                                </>
                            )}
                        </Form>
                    </section>
                )}

                {invitations.length > 0 && (
                    <section className="mb-6 overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                        <div className="border-b border-kumo-line px-4 py-2.5 text-[11.5px] text-kumo-subtle">
                            Undangan menunggu
                        </div>
                        {invitations.map((invitation) => {
                            const link = `/invite/${invitation.id}`;
                            return (
                                <div
                                    key={invitation.id}
                                    className="flex flex-wrap items-center gap-3 border-b border-kumo-hairline px-4 py-3 last:border-b-0"
                                >
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">{invitation.email}</p>
                                        <p className="text-[11.5px] text-kumo-subtle">
                                            {roleLabel(invitation.role)} · diundang {invitation.inviterName}
                                        </p>
                                    </div>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => {
                                            void navigator.clipboard
                                                .writeText(`${window.location.origin}${link}`)
                                                .then(() => toast('Tautan undangan disalin.'))
                                                .catch(() =>
                                                    toast('Tautan gagal disalin. Salin manual dari browser.', 'error'),
                                                );
                                        }}
                                    >
                                        Salin tautan
                                    </Button>
                                    {can_manage && (
                                        <Button
                                            variant="secondary-destructive"
                                            size="sm"
                                            type="button"
                                            onClick={() => setCancelling(invitation)}
                                        >
                                            Batalkan
                                        </Button>
                                    )}
                                </div>
                            );
                        })}
                    </section>
                )}

                <section className="overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    {members.map((entry) => {
                        const isOwner = entry.role.split(',').some((r) => r.trim() === 'owner');
                        const isSelf = entry.userId === user.id;

                        return (
                            <div
                                key={entry.id}
                                className="flex flex-wrap items-center gap-3 border-b border-kumo-hairline px-4 py-3 last:border-b-0"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-medium text-kumo-strong">
                                        {entry.name}
                                        {isSelf && <span className="ml-2 text-[11px] text-kumo-subtle">(Anda)</span>}
                                    </p>
                                    <p className="truncate text-[11.5px] text-kumo-subtle">{entry.email}</p>
                                </div>

                                <span className="text-[11.5px] text-kumo-subtle tabular-nums">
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
                                                <select name="role" defaultValue={entry.role} className={inputClass}>
                                                    <option value="admin">Admin</option>
                                                    <option value="member">Member</option>
                                                </select>
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    type="submit"
                                                    disabled={processing}
                                                >
                                                    Simpan
                                                </Button>
                                            </>
                                        )}
                                    </Form>
                                ) : (
                                    <span className="rounded-full border border-kumo-line px-2.5 py-0.5 text-[11.5px] text-kumo-subtle">
                                        {roleLabel(entry.role)}
                                    </span>
                                )}

                                {is_owner && !isOwner && !isSelf && (
                                    <Button
                                        variant="secondary-destructive"
                                        size="sm"
                                        type="button"
                                        onClick={() => setRemoving(entry)}
                                    >
                                        Keluarkan
                                    </Button>
                                )}
                            </div>
                        );
                    })}
                </section>
            </ConsoleShell>

            {cancelling && (
                <ConfirmModal
                    open
                    onClose={() => setCancelling(null)}
                    title="Batalkan undangan"
                    description={cancelling.email}
                    action={`/dashboard/members/invitations/${cancelling.id}`}
                    confirmLabel="Batalkan undangan"
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        Tautan undangan berhenti berlaku. Orang ini tidak bisa bergabung memakai tautan tersebut.
                    </p>
                </ConfirmModal>
            )}

            {removing && (
                <ConfirmModal
                    open
                    onClose={() => setRemoving(null)}
                    title="Keluarkan anggota"
                    description={removing.name}
                    action={`/dashboard/members/${removing.id}`}
                    confirmLabel="Keluarkan"
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        {removing.email} kehilangan akses ke {organization.name}. Tindakan ini bisa diulang dengan
                        mengundang kembali.
                    </p>
                </ConfirmModal>
            )}
        </>
    );
}
