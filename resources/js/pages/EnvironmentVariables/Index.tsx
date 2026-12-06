import { Banner, Button } from '@cloudflare/kumo';
import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { ConfirmModal, Empty, Field, Modal, csrfToken, inputClass } from '../../components/ui';
import { Plus } from '@phosphor-icons/react';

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
    const [deleting, setDeleting] = useState<VariableSummary | null>(null);

    async function reveal(variable: VariableSummary) {
        setRevealError(null);
        const response = await fetch(`/dashboard/services/${service.id}/environment-variables/${variable.id}/reveal`, {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'X-XSRF-TOKEN': csrfToken(),
            },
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
                        <Button variant="primary" type="button" onClick={() => setCreateOpen(true)} icon={Plus}>
                            Variable baru
                        </Button>
                    ) : undefined
                }
            >
                <div className="mb-4 flex items-center gap-2 text-[12px] text-kumo-subtle">
                    <Link href="/dashboard/projects" className="no-underline hover:text-kumo-default">
                        Project
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/projects/${project.id}`} className="no-underline hover:text-kumo-default">
                        {project.name}
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/services/${service.id}`} className="no-underline hover:text-kumo-default">
                        {service.name}
                    </Link>
                    <span>/</span>
                    <span className="text-kumo-default">Environment</span>
                </div>

                {needs_redeploy && (
                    <Banner
                        className="mb-4"
                        size="sm"
                        variant="alert"
                        description="Perubahan belum live. Deploy ulang Service agar nilai baru dipakai."
                    />
                )}

                <section className="overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    {variables.length === 0 ? (
                        <Empty
                            title="Belum ada Environment Variable"
                            hint="Nilai disegel AES-256-GCM dan hanya dibuka saat diminta."
                            compact
                        />
                    ) : (
                        variables.map((variable) => (
                            <div
                                key={variable.id}
                                className="flex items-center gap-4 border-b border-kumo-hairline px-4 py-3 last:border-b-0"
                            >
                                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-kumo-default">
                                    {variable.key}
                                </span>
                                <span className="font-mono text-[12px] text-kumo-subtle">{variable.maskedValue}</span>
                                <div className="flex items-center gap-2">
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => reveal(variable)}
                                    >
                                        Lihat
                                    </Button>
                                    {can_manage && (
                                        <>
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                type="button"
                                                onClick={() => setEditing(variable)}
                                            >
                                                Ubah
                                            </Button>
                                            <Button
                                                variant="secondary-destructive"
                                                size="sm"
                                                type="button"
                                                onClick={() => setDeleting(variable)}
                                            >
                                                Hapus
                                            </Button>
                                        </>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </section>

                {revealError && <p className="mt-3 text-[12px] text-kumo-danger">{revealError}</p>}
            </ConsoleShell>

            {createOpen && (
                <Form
                    action={`/dashboard/services/${service.id}/environment-variables`}
                    method="post"
                    onSuccess={() => setCreateOpen(false)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setCreateOpen(false)}
                            title="Environment Variable baru"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        onClick={() => setCreateOpen(false)}
                                        disabled={processing}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Menyimpan…' : 'Simpan'}
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-4">
                                <Field label="Key" error={errors.key}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="key"
                                            required
                                            maxLength={128}
                                            placeholder="API_TOKEN"
                                            autoFocus
                                            className={inputClass}
                                        />
                                    )}
                                </Field>
                                <Field label="Value" error={errors.value}>
                                    {({ id, describedBy, invalid }) => (
                                        <textarea
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="value"
                                            required
                                            rows={3}
                                            className={`${inputClass} h-auto py-2`}
                                        />
                                    )}
                                </Field>
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            {editing && (
                <Form
                    action={`/dashboard/services/${service.id}/environment-variables/${editing.id}`}
                    method="patch"
                    onSuccess={() => setEditing(null)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setEditing(null)}
                            title={`Ubah ${editing.key}`}
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        onClick={() => setEditing(null)}
                                        disabled={processing}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Menyimpan…' : 'Simpan'}
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-4">
                                <Field label="Key" error={errors.key}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="key"
                                            defaultValue={editing.key}
                                            maxLength={128}
                                            className={inputClass}
                                        />
                                    )}
                                </Field>
                                <Field label="Value baru" error={errors.value}>
                                    {({ id, describedBy, invalid }) => (
                                        <textarea
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="value"
                                            rows={3}
                                            placeholder="Biarkan kosong untuk mempertahankan nilai lama"
                                            className={`${inputClass} h-auto py-2`}
                                        />
                                    )}
                                </Field>
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            {revealed && (
                <Modal
                    open
                    onClose={() => setRevealed(null)}
                    title={revealed.key}
                    footer={
                        <Button variant="primary" type="button" onClick={() => setRevealed(null)}>
                            Tutup
                        </Button>
                    }
                >
                    <div className="space-y-3">
                        <p className="text-[12px] text-kumo-subtle">
                            Nilai ini tidak dicatat di log. Tutup setelah selesai.
                        </p>
                        <pre className="overflow-x-auto rounded-md bg-kumo-elevated ring ring-kumo-hairline p-3 font-mono text-[12px] text-kumo-default">
                            {revealed.value}
                        </pre>
                    </div>
                </Modal>
            )}

            {deleting && (
                <ConfirmModal
                    open
                    onClose={() => setDeleting(null)}
                    title="Hapus Environment Variable"
                    description={deleting.key}
                    action={`/dashboard/services/${service.id}/environment-variables/${deleting.id}`}
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        Variable ini dihapus dari Service. Deploy ulang agar Service memakai konfigurasi terbaru.
                    </p>
                </ConfirmModal>
            )}
        </>
    );
}
