import { Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { Modal, inputClass } from '../../components/ui';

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
            <Head title="Pengaturan" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Pengaturan Organization"
                description="Identitas, kuota, dan tindakan berbahaya untuk Organization ini."
            >
                <section className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                            Identitas
                        </h2>
                        <dl className="mt-4 space-y-3 text-[12.5px]">
                            <div>
                                <dt className="text-kumo-subtle">Organization ID</dt>
                                <dd className="mt-1 flex items-center gap-2">
                                    <code className="flex-1 overflow-x-auto rounded-md bg-kumo-elevated ring ring-kumo-hairline px-2.5 py-1.5 font-mono text-[11.5px] whitespace-nowrap text-kumo-default">
                                        {organization.id}
                                    </code>
                                    <Button variant="secondary" size="sm" type="button" onClick={() => void copyId()}>
                                        {copied ? 'Tersalin' : 'Salin'}
                                    </Button>
                                </dd>
                            </div>
                            <div>
                                <dt className="text-kumo-subtle">Slug</dt>
                                <dd className="mt-0.5 font-mono text-kumo-default">{organization.slug}</dd>
                            </div>
                            <div>
                                <dt className="text-kumo-subtle">Dibuat</dt>
                                <dd className="mt-0.5 text-kumo-default">{formatDate(organization.createdAt)}</dd>
                            </div>
                            <div>
                                <dt className="text-kumo-subtle">Peran Anda</dt>
                                <dd className="mt-0.5 text-kumo-default">{member.role}</dd>
                            </div>
                        </dl>
                    </div>

                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                            Ganti nama
                        </h2>
                        <p className="mt-1 text-[12.5px] text-kumo-subtle">
                            Nama tampil di header console dan halaman Member.
                        </p>
                        {can_manage ? (
                            <Form action="/dashboard/settings/organization" method="post" className="mt-4 space-y-3">
                                {({ errors, processing }) => (
                                    <>
                                        <label className="block">
                                            <span className="mb-1 block text-[12px] font-medium text-kumo-default">
                                                Nama Organization
                                            </span>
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
                                                <span
                                                    id="org-settings-name-error"
                                                    className="mt-1 block text-[11.5px] text-kumo-danger"
                                                >
                                                    {errors.name}
                                                </span>
                                            )}
                                        </label>
                                        <Button variant="primary" type="submit" disabled={processing}>
                                            {processing ? 'Menyimpan…' : 'Simpan nama'}
                                        </Button>
                                    </>
                                )}
                            </Form>
                        ) : (
                            <p className="mt-3 text-[12.5px] text-kumo-subtle">
                                Hanya owner atau admin yang bisa mengganti nama.
                            </p>
                        )}
                    </div>
                </section>

                <section className="mt-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                    <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">Kuota</h2>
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
                </section>

                {can_delete && (
                    <section className="mt-8 rounded-lg bg-kumo-danger-tint p-5 ring ring-kumo-danger/25">
                        <h2 className="text-[13px] font-semibold text-kumo-danger">Hapus Organization</h2>
                        <p className="mt-1 max-w-xl text-[12.5px] text-kumo-subtle">
                            Menghapus Organization menghapus seluruh Project, Service, Database, Domain, dan Backup di
                            dalamnya. Tindakan ini tidak bisa dibatalkan.
                        </p>
                        <Button
                            variant="secondary-destructive"
                            type="button"
                            className="mt-3"
                            onClick={() => setDeleteOpen(true)}
                        >
                            Hapus Organization
                        </Button>
                    </section>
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
                            title="Hapus Organization"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => setDeleteOpen(false)}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="destructive" type="submit" disabled={processing}>
                                        Hapus Organization
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-3">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Ketik <span className="font-mono text-kumo-default">{organization.name}</span> untuk
                                    konfirmasi.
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
