import { Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import {
    Card,
    CardDescription,
    CardTitle,
    DangerCard,
    FieldError,
    FieldLabel,
    inputClass,
    Modal,
    SectionLabel,
} from '../../components/ui';

interface Counts {
    projects: number;
    services: number;
    databases: number;
    buckets: number;
}

interface Limits {
    projects: number;
    services: number;
    databasesPerProject: number;
    bucketsPerProject: number;
}

function formatDate(value: string) {
    return new Date(value).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
    });
}

export default function SettingsIndex({
    user,
    organization,
    member,
    counts,
    limits,
    can_manage,
    can_delete,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization & { slug: string; createdAt: string };
    member: ConsoleMember;
    counts: Counts;
    limits: Limits;
    can_manage: boolean;
    can_delete: boolean;
}) {
    const [copied, setCopied] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);

    async function copyId() {
        try {
            await navigator.clipboard.writeText(organization.id);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
        } catch {
            setCopied(false);
        }
    }

    return (
        <>
            <Head title="Settings" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Organization settings"
                description="Identity, quotas, and dangerous actions for this Organization."
            >
                <section className="grid gap-4 lg:grid-cols-2">
                    <Card padding="lg">
                        <SectionLabel>Identitas</SectionLabel>
                        <dl className="mt-4 space-y-3 text-[12.5px]">
                            <div>
                                <dt className="text-kumo-subtle">Organization ID</dt>
                                <dd className="mt-1 flex items-center gap-2">
                                    <code className="flex-1 overflow-x-auto rounded-md bg-kumo-elevated ring ring-kumo-hairline px-2.5 py-1.5 font-mono text-[11.5px] whitespace-nowrap text-kumo-default">
                                        {organization.id}
                                    </code>
                                    <Button variant="secondary" size="sm" type="button" onClick={() => void copyId()}>
                                        {copied ? 'Copied' : 'Copy'}
                                    </Button>
                                </dd>
                            </div>
                            <div>
                                <dt className="text-kumo-subtle">Slug</dt>
                                <dd className="mt-0.5 font-mono text-kumo-default">{organization.slug}</dd>
                            </div>
                            <div>
                                <dt className="text-kumo-subtle">Created</dt>
                                <dd className="mt-0.5 text-kumo-default">{formatDate(organization.createdAt)}</dd>
                            </div>
                            <div>
                                <dt className="text-kumo-subtle">Your role</dt>
                                <dd className="mt-0.5 text-kumo-default">{member.role}</dd>
                            </div>
                        </dl>
                    </Card>

                    <Card padding="lg">
                        <SectionLabel>Rename</SectionLabel>
                        <CardDescription>The name shown in the console header and on the Member page.</CardDescription>
                        {can_manage ? (
                            <Form action="/dashboard/settings/organization" method="post" className="mt-4 space-y-3">
                                {({ errors, processing }) => (
                                    <>
                                        <label className="block">
                                            <FieldLabel>Organization name</FieldLabel>
                                            <input
                                                name="name"
                                                required
                                                maxLength={100}
                                                defaultValue={organization.name}
                                                aria-invalid={errors.name ? true : undefined}
                                                aria-describedby={errors.name ? 'org-settings-name-error' : undefined}
                                                className={inputClass}
                                            />
                                            {errors.name && (
                                                <FieldError id="org-settings-name-error">{errors.name}</FieldError>
                                            )}
                                        </label>
                                        <Button variant="primary" type="submit" disabled={processing}>
                                            {processing ? 'Saving…' : 'Save name'}
                                        </Button>
                                    </>
                                )}
                            </Form>
                        ) : (
                            <p className="mt-3 text-[12.5px] text-kumo-subtle">
                                Only the owner or an admin can rename it.
                            </p>
                        )}
                    </Card>
                </section>

                <Card as="section" padding="lg" className="mt-4">
                    <SectionLabel>Quota</SectionLabel>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <Quota label="Project" value={counts.projects} limit={limits.projects} />
                        <Quota label="Service" value={counts.services} limit={limits.services} />
                        <Quota
                            label="Database"
                            value={counts.databases}
                            limit={limits.projects * limits.databasesPerProject}
                        />
                        <Quota
                            label="Bucket"
                            value={counts.buckets}
                            limit={limits.projects * limits.bucketsPerProject}
                        />
                    </div>
                </Card>

                {can_delete && (
                    <DangerCard className="mt-8">
                        <CardTitle tone="danger">Delete Organization</CardTitle>
                        <p className="mt-1 max-w-xl text-[12.5px] text-kumo-subtle">
                            Deleting the Organization deletes every Project, Service, Database, Domain, and Backup inside
                            it. This action cannot be undone.
                        </p>
                        <Button
                            variant="secondary-destructive"
                            type="button"
                            className="mt-3"
                            onClick={() => setDeleteOpen(true)}
                        >
                            Delete Organization
                        </Button>
                    </DangerCard>
                )}
            </ConsoleShell>

            {deleteOpen && (
                <Form
                    action="/dashboard/settings/organization/delete"
                    method="post"
                    onSuccess={() => setDeleteOpen(false)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setDeleteOpen(false)}
                            title="Delete Organization"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => setDeleteOpen(false)}
                                    >
                                        Cancel
                                    </Button>
                                    <Button variant="destructive" type="submit" disabled={processing}>
                                        Delete Organization
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-3">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Type <span className="font-mono text-kumo-default">{organization.name}</span> to
                                    confirm.
                                </p>
                                <input
                                    name="confirmation"
                                    required
                                    autoFocus
                                    placeholder={organization.name}
                                    aria-invalid={errors.confirmation ? true : undefined}
                                    aria-describedby={
                                        errors.confirmation ? 'organization-confirmation-error' : undefined
                                    }
                                    className={inputClass}
                                />
                                {errors.confirmation && (
                                    <p id="organization-confirmation-error" className="text-[12px] text-kumo-danger">
                                        {errors.confirmation}
                                    </p>
                                )}
                            </div>
                        </Modal>
                    )}
                </Form>
            )}
        </>
    );
}

function Quota({ label, value, limit }: { label: string; value: number; limit: number }) {
    const percent = limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : 0;

    return (
        <div className="rounded-lg bg-kumo-elevated ring ring-kumo-hairline px-3 py-2.5">
            <div className="flex items-baseline justify-between">
                <span className="text-[12px] text-kumo-subtle">{label}</span>
                <span className="text-[12.5px] text-kumo-default tabular-nums">
                    {value} / {limit}
                </span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-kumo-tint">
                <div className="h-full rounded-full bg-kumo-brand" style={{ width: `${percent}%` }} />
            </div>
        </div>
    );
}
