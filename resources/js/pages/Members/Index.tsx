import { Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    roleLabel,
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import {
    Card,
    CardDescription,
    CardTitle,
    ConfirmModal,
    FieldError,
    FieldLabel,
    inputClass,
} from '../../components/ui';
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
            <Head title="Members" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Members"
                description={`${members.length} members in ${organization.name}`}
            >
                {can_manage && (
                    <Card as="section" padding="lg" className="mb-6">
                        <CardTitle>Invite members</CardTitle>
                        <CardDescription>
                            Invitations are valid for 7 days. The email is sent through the platform mail configuration;
                            the link can also copied from the list below.
                        </CardDescription>
                        <Form
                            action="/dashboard/members/invite"
                            method="post"
                            className="mt-4 flex flex-wrap items-end gap-3"
                        >
                            {({ errors, processing }) => (
                                <>
                                    <label className="block">
                                        <FieldLabel>Email</FieldLabel>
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
                                            <FieldError id="invite-email-error">{errors.email}</FieldError>
                                        )}
                                    </label>
                                    <label className="block">
                                        <FieldLabel>Role</FieldLabel>
                                        <select name="role" defaultValue="member" className={inputClass}>
                                            <option value="member">Member</option>
                                            <option value="admin">Admin</option>
                                        </select>
                                    </label>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Sending…' : 'Send invitation'}
                                    </Button>
                                </>
                            )}
                        </Form>
                    </Card>
                )}

                {invitations.length > 0 && (
                    <Card as="section" className="mb-6 overflow-hidden">
                        <div className="border-b border-kumo-line px-4 py-2.5 text-[11.5px] text-kumo-subtle">
                            Pending invitations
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
                                                .then(() => toast('Invitation link copied.'))
                                                .catch(() =>
                                                    toast(
                                                        'Failed to copy the link. Copy it from the browser manually.',
                                                        'error',
                                                    ),
                                                );
                                        }}
                                    >
                                        Copy link
                                    </Button>
                                    {can_manage && (
                                        <Button
                                            variant="secondary-destructive"
                                            size="sm"
                                            type="button"
                                            onClick={() => setCancelling(invitation)}
                                        >
                                            Cancel
                                        </Button>
                                    )}
                                </div>
                            );
                        })}
                    </Card>
                )}

                <Card as="section" className="overflow-hidden">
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
                                        {isSelf && <span className="ml-2 text-[11px] text-kumo-subtle">(you)</span>}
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
                                                    Save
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
                                        Remove
                                    </Button>
                                )}
                            </div>
                        );
                    })}
                </Card>
            </ConsoleShell>

            {cancelling && (
                <ConfirmModal
                    open
                    onClose={() => setCancelling(null)}
                    title="Cancel invitation"
                    description={cancelling.email}
                    action={`/dashboard/members/invitations/${cancelling.id}`}
                    confirmLabel="Cancel invitation"
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        The invitation link stops working. This person can no longer join with that link.
                    </p>
                </ConfirmModal>
            )}

            {removing && (
                <ConfirmModal
                    open
                    onClose={() => setRemoving(null)}
                    title="Remove member"
                    description={removing.name}
                    action={`/dashboard/members/${removing.id}`}
                    confirmLabel="Remove"
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        {removing.email} loses access to {organization.name}. This action can be undone by inviting them
                        again.
                    </p>
                </ConfirmModal>
            )}
        </>
    );
}
