import { Form, Head } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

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

const inputClass =
    'h-[36px] w-full rounded-md border border-white/10 bg-black/40 px-3 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]';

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
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Identitas</h2>
                        <dl className="mt-4 space-y-3 text-[12.5px]">
                            <div>
                                <dt className="text-zinc-500">Organization ID</dt>
                                <dd className="mt-1 flex items-center gap-2">
                                    <code className="flex-1 overflow-x-auto rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-[11.5px] whitespace-nowrap text-zinc-300">
                                        {organization.id}
                                    </code>
                                    <button
                                        type="button"
                                        onClick={() => void copyId()}
                                        className="rounded-md border border-white/10 px-2.5 py-1.5 text-[11.5px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-100"
                                    >
                                        {copied ? 'Tersalin' : 'Salin'}
                                    </button>
                                </dd>
                            </div>
                            <div>
                                <dt className="text-zinc-500">Slug</dt>
                                <dd className="mt-0.5 font-mono text-zinc-300">{organization.slug}</dd>
                            </div>
                            <div>
                                <dt className="text-zinc-500">Dibuat</dt>
                                <dd className="mt-0.5 text-zinc-300">{formatDate(organization.createdAt)}</dd>
                            </div>
                            <div>
                                <dt className="text-zinc-500">Peran Anda</dt>
                                <dd className="mt-0.5 text-zinc-300">{member.role}</dd>
                            </div>
                        </dl>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Ganti nama</h2>
                        <p className="mt-1 text-[12.5px] text-zinc-500">
                            Nama tampil di header console dan halaman Member.
                        </p>
                        {can_manage ? (
                            <Form action="/dashboard/settings/organization" method="post" className="mt-4 space-y-3">
                                {({ errors, processing }) => (
                                    <>
                                        <label className="block">
                                            <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                                Nama Organization
                                            </span>
                                            <input
                                                name="name"
                                                required
                                                maxLength={100}
                                                defaultValue={organization.name}
                                                className={inputClass}
                                            />
                                            {errors.name && (
                                                <span className="mt-1 block text-[11.5px] text-red-400">
                                                    {errors.name}
                                                </span>
                                            )}
                                        </label>
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="h-[36px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                        >
                                            {processing ? 'Menyimpan…' : 'Simpan nama'}
                                        </button>
                                    </>
                                )}
                            </Form>
                        ) : (
                            <p className="mt-3 text-[12.5px] text-zinc-400">
                                Hanya owner atau admin yang bisa mengganti nama.
                            </p>
                        )}
                    </div>
                </section>

                <section className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                    <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Kuota</h2>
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
                    <section className="mt-8 rounded-xl border border-red-500/20 bg-red-500/[0.03] p-5">
                        <h2 className="text-[13px] font-semibold text-red-300">Hapus Organization</h2>
                        <p className="mt-1 max-w-xl text-[12.5px] text-zinc-500">
                            Menghapus Organization menghapus seluruh Project, Service, Database, Domain, dan Backup di
                            dalamnya. Tindakan ini tidak bisa dibatalkan.
                        </p>
                        <button
                            type="button"
                            onClick={() => setDeleteOpen(true)}
                            className="mt-3 rounded-md border border-red-500/30 px-3 py-1.5 text-[12.5px] text-red-300 transition hover:bg-red-500/10"
                        >
                            Hapus Organization
                        </button>
                    </section>
                )}
            </ConsoleShell>

            {deleteOpen && (
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16">
                    <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#101214] shadow-2xl">
                        <div className="border-b border-white/10 px-5 py-4">
                            <h2 className="text-[14px] font-semibold">Hapus Organization</h2>
                        </div>
                        <Form
                            action="/dashboard/settings/organization/delete"
                            method="post"
                            onSuccess={() => setDeleteOpen(false)}
                        >
                            {({ errors, processing }) => (
                                <>
                                    <div className="space-y-3 px-5 py-5">
                                        <p className="text-[12.5px] text-zinc-400">
                                            Ketik <span className="font-mono text-zinc-200">{organization.name}</span>{' '}
                                            untuk konfirmasi.
                                        </p>
                                        <input
                                            name="confirmation"
                                            required
                                            autoFocus
                                            placeholder={organization.name}
                                            className={inputClass}
                                        />
                                        {errors.confirmation && (
                                            <p className="text-[12px] text-red-400">{errors.confirmation}</p>
                                        )}
                                    </div>
                                    <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
                                        <button
                                            type="button"
                                            onClick={() => setDeleteOpen(false)}
                                            className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400"
                                        >
                                            Batal
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="rounded-md bg-red-500/90 px-3.5 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-50"
                                        >
                                            Hapus Organization
                                        </button>
                                    </div>
                                </>
                            )}
                        </Form>
                    </div>
                </div>
            )}
        </>
    );
}

function Quota({ label, value, limit }: { label: string; value: number; limit: number }) {
    const percent = limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : 0;

    return (
        <div className="rounded-lg border border-white/10 bg-black/20 px-3 py-2.5">
            <div className="flex items-baseline justify-between">
                <span className="text-[12px] text-zinc-500">{label}</span>
                <span className="text-[12.5px] text-zinc-300 tabular-nums">
                    {value} / {limit}
                </span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-[#f6821f]" style={{ width: `${percent}%` }} />
            </div>
        </div>
    );
}
