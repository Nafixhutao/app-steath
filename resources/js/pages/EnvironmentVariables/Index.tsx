import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface ServiceSummary {
    id: string;
    name: string;
    branch: string;
}

interface ProjectSummary {
    id: string;
    name: string;
}

interface VariableSummary {
    id: string;
    serviceId: string;
    key: string;
    maskedValue: string;
}

export default function EnvironmentVariablesIndex({
    user,
    organization,
    member,
    service,
    project,
    variables,
    needs_redeploy,
    can_manage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    service: ServiceSummary;
    project: ProjectSummary;
    variables: VariableSummary[];
    needs_redeploy: boolean;
    can_manage: boolean;
}) {
    const [createOpen, setCreateOpen] = useState(false);
    const [editing, setEditing] = useState<VariableSummary | null>(null);
    const [revealed, setRevealed] = useState<{ key: string; value: string } | null>(null);
    const [revealError, setRevealError] = useState<string | null>(null);

    async function reveal(variable: VariableSummary) {
        setRevealError(null);
        const response = await fetch(`/dashboard/services/${service.id}/environment-variables/${variable.id}/reveal`, {
            method: 'POST',
            headers: { Accept: 'application/json' },
        });
        if (!response.ok) {
            setRevealError('Nilai tidak bisa dibuka. Coba lagi.');
            return;
        }
        const body = (await response.json()) as { data: { key: string; value: string } };
        setRevealed(body.data);
    }

    return (
        <>
            <Head title={`Environment Variable · ${service.name}`} />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Environment Variable"
                description={`${project.name} / ${service.name}`}
                actions={
                    can_manage ? (
                        <button
                            type="button"
                            onClick={() => setCreateOpen(true)}
                            className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] transition hover:bg-[#f9a45c]"
                        >
                            + Variable baru
                        </button>
                    ) : undefined
                }
            >
                <div className="mb-4 flex items-center gap-2 text-[12px] text-zinc-500">
                    <Link href="/dashboard/projects" className="no-underline hover:text-zinc-300">
                        Project
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/projects/${project.id}`} className="no-underline hover:text-zinc-300">
                        {project.name}
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/services/${service.id}`} className="no-underline hover:text-zinc-300">
                        {service.name}
                    </Link>
                    <span>/</span>
                    <span className="text-zinc-300">Environment</span>
                </div>

                {needs_redeploy && (
                    <p className="mb-4 rounded-md border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        Perubahan belum live. Deploy ulang Service agar nilai baru dipakai.
                    </p>
                )}

                <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    {variables.length === 0 ? (
                        <div className="px-6 py-12 text-center">
                            <p className="text-[13px] text-zinc-400">Belum ada Environment Variable.</p>
                            <p className="mt-1 text-[12px] text-zinc-500">
                                Nilai disegel AES-256-GCM dan hanya dibuka saat diminta.
                            </p>
                        </div>
                    ) : (
                        variables.map((variable) => (
                            <div
                                key={variable.id}
                                className="flex items-center gap-4 border-b border-white/5 px-4 py-3 last:border-b-0"
                            >
                                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-zinc-200">
                                    {variable.key}
                                </span>
                                <span className="font-mono text-[12px] text-zinc-500">{variable.maskedValue}</span>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => reveal(variable)}
                                        className="rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-400 transition hover:text-zinc-100"
                                    >
                                        Lihat
                                    </button>
                                    {can_manage && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => setEditing(variable)}
                                                className="rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-400 transition hover:text-zinc-100"
                                            >
                                                Ubah
                                            </button>
                                            <Form
                                                action={`/dashboard/services/${service.id}/environment-variables/${variable.id}`}
                                                method="delete"
                                                className="inline"
                                            >
                                                {({ processing }) => (
                                                    <button
                                                        type="submit"
                                                        disabled={processing}
                                                        className="rounded-md border border-red-500/25 px-2.5 py-1 text-[11.5px] text-red-300 transition hover:bg-red-500/10 disabled:opacity-50"
                                                    >
                                                        Hapus
                                                    </button>
                                                )}
                                            </Form>
                                        </>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </section>

                {revealError && <p className="mt-3 text-[12px] text-red-400">{revealError}</p>}
            </ConsoleShell>

            {createOpen && (
                <Modal onClose={() => setCreateOpen(false)} title="Environment Variable baru">
                    <Form
                        action={`/dashboard/services/${service.id}/environment-variables`}
                        method="post"
                        onSuccess={() => setCreateOpen(false)}
                    >
                        {({ errors, processing }) => (
                            <>
                                <div className="space-y-4 px-5 py-5">
                                    <Field label="Key" error={errors.key}>
                                        <input
                                            name="key"
                                            required
                                            maxLength={128}
                                            placeholder="API_TOKEN"
                                            autoFocus
                                            className={inputClass}
                                        />
                                    </Field>
                                    <Field label="Value" error={errors.value}>
                                        <textarea
                                            name="value"
                                            required
                                            rows={3}
                                            className={`${inputClass} h-auto py-2`}
                                        />
                                    </Field>
                                </div>
                                <ModalFooter
                                    processing={processing}
                                    onCancel={() => setCreateOpen(false)}
                                    submit="Simpan"
                                />
                            </>
                        )}
                    </Form>
                </Modal>
            )}

            {editing && (
                <Modal onClose={() => setEditing(null)} title={`Ubah ${editing.key}`}>
                    <Form
                        action={`/dashboard/services/${service.id}/environment-variables/${editing.id}`}
                        method="patch"
                        onSuccess={() => setEditing(null)}
                    >
                        {({ errors, processing }) => (
                            <>
                                <div className="space-y-4 px-5 py-5">
                                    <Field label="Key" error={errors.key}>
                                        <input
                                            name="key"
                                            defaultValue={editing.key}
                                            maxLength={128}
                                            className={inputClass}
                                        />
                                    </Field>
                                    <Field label="Value baru" error={errors.value}>
                                        <textarea
                                            name="value"
                                            rows={3}
                                            placeholder="Biarkan kosong untuk mempertahankan nilai lama"
                                            className={`${inputClass} h-auto py-2`}
                                        />
                                    </Field>
                                </div>
                                <ModalFooter
                                    processing={processing}
                                    onCancel={() => setEditing(null)}
                                    submit="Simpan"
                                />
                            </>
                        )}
                    </Form>
                </Modal>
            )}

            {revealed && (
                <Modal onClose={() => setRevealed(null)} title={revealed.key}>
                    <div className="space-y-3 px-5 py-5">
                        <p className="text-[12px] text-zinc-500">
                            Nilai ini tidak dicatat di log. Tutup setelah selesai.
                        </p>
                        <pre className="overflow-x-auto rounded-md border border-white/10 bg-black/50 p-3 font-mono text-[12px] text-zinc-200">
                            {revealed.value}
                        </pre>
                    </div>
                    <div className="flex justify-end border-t border-white/10 px-5 py-4">
                        <button
                            type="button"
                            onClick={() => setRevealed(null)}
                            className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d]"
                        >
                            Tutup
                        </button>
                    </div>
                </Modal>
            )}
        </>
    );
}

const inputClass =
    'h-[36px] w-full rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]';

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
    return (
        <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-zinc-300">{label}</span>
            {children}
            {error && <span className="mt-1 block text-[11.5px] text-red-400">{error}</span>}
        </label>
    );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
    return (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16">
            <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#101214] shadow-2xl">
                <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                    <h2 className="text-[14px] font-semibold">{title}</h2>
                    <button
                        type="button"
                        onClick={onClose}
                        className="text-zinc-500 transition hover:text-zinc-200"
                        aria-label="Tutup"
                    >
                        ✕
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
}

function ModalFooter({ processing, onCancel, submit }: { processing: boolean; onCancel: () => void; submit: string }) {
    return (
        <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
            <button
                type="button"
                onClick={onCancel}
                disabled={processing}
                className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400"
            >
                Batal
            </button>
            <button
                type="submit"
                disabled={processing}
                className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
            >
                {processing ? 'Menyimpan…' : submit}
            </button>
        </div>
    );
}
