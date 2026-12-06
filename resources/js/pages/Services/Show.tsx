import { Banner, Button, LinkButton } from '@cloudflare/kumo';
import { Form, Head, Link, usePoll } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { ConfirmModal, Dot, Field, Modal, inputClass, statusLabel } from '../../components/ui';
import LogStream from '../../components/log-stream';

interface ProjectSummary {
    id: string;
    name: string;
    slug: string;
}

interface DeploymentSummary {
    id: string;
    status: string;
    commitSha: string | null;
    imageRef: string | null;
    errorMessage: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    createdAt: string;
}

interface VolumeSummary {
    id: string;
    serviceId: string;
    mountPath: string;
    sizeMb: number;
    usageMb: number | null;
    exists: boolean;
    createdAt: string;
    updatedAt: string;
}

interface ServiceVolume {
    volume: VolumeSummary | null;
    needsRedeploy: boolean;
}

interface ServiceSummary {
    id: string;
    projectId: string;
    name: string;
    slug: string;
    repoUrl: string;
    branch: string;
    dockerfilePath: string;
    containerPort: number;
    healthPath: string | null;
    status: string;
    platformHostname: string;
    url: string;
    cpuLimit: number;
    memoryLimitMb: number;
    autoDeploy: boolean;
    needsRedeploy: boolean;
    createdAt: string;
    updatedAt: string;
}

function serviceStatusLabel(status: string): string {
    return status === 'not_deployed' ? 'Belum di-deploy' : statusLabel(status);
}

function formatTime(value: string) {
    return new Date(value).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export default function ServiceShow({
    user,
    organization,
    member,
    service,
    project,
    deployments,
    volume,
    can_manage,
    can_deploy,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    service: ServiceSummary;
    project: ProjectSummary;
    deployments: DeploymentSummary[];
    volume: ServiceVolume;
    can_manage: boolean;
    can_deploy: boolean;
}) {
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    const [volumeDeleteOpen, setVolumeDeleteOpen] = useState(false);

    usePoll(10000, { only: ['service', 'deployments', 'volume'] });

    return (
        <>
            <Head title={service.name} />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title={service.name}
                description={`${project.name} · ${service.repoUrl.replace(/^https:\/\//, '')} @ ${service.branch}`}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-2 rounded-full border border-kumo-line bg-kumo-base px-3 py-1.5 text-[12px] text-kumo-default">
                            <Dot status={service.status} />
                            {serviceStatusLabel(service.status)}
                        </span>
                        {can_deploy && service.status === 'stopped' && (
                            <PowerButton serviceId={service.id} action="start" label="Mulai" tone="neutral" />
                        )}
                        {can_deploy && service.status === 'running' && (
                            <>
                                <PowerButton serviceId={service.id} action="restart" label="Restart" tone="neutral" />
                                <PowerButton serviceId={service.id} action="stop" label="Stop" tone="danger" />
                            </>
                        )}
                    </div>
                }
            >
                <div className="mb-5 flex items-center gap-2 text-[12px] text-kumo-subtle">
                    <Link href="/dashboard/projects" className="no-underline hover:text-kumo-default">
                        Project
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/projects/${project.id}`} className="no-underline hover:text-kumo-default">
                        {project.name}
                    </Link>
                    <span>/</span>
                    <span className="text-kumo-default">{service.name}</span>
                </div>

                <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <div className="flex items-center justify-between gap-2">
                            <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                                Konfigurasi
                            </h2>
                            {can_manage && (
                                <Button variant="secondary" size="sm" type="button" onClick={() => setEditOpen(true)}>
                                    Edit
                                </Button>
                            )}
                        </div>
                        <dl className="mt-4 grid grid-cols-[140px_1fr] gap-x-4 gap-y-2.5 text-[12.5px]">
                            <Row label="Repository">
                                <span className="font-mono break-all">
                                    {service.repoUrl.replace(/^https:\/\//, '')}
                                </span>
                            </Row>
                            <Row label="Branch">
                                <span className="font-mono">{service.branch}</span>
                            </Row>
                            <Row label="Dockerfile">
                                <span className="font-mono">{service.dockerfilePath}</span>
                            </Row>
                            <Row label="Port container">{service.containerPort}</Row>
                            <Row label="Health path">
                                <span className="font-mono">{service.healthPath ?? 'belum ada'}</span>
                            </Row>
                            <Row label="CPU / RAM">
                                {service.cpuLimit} CPU · {service.memoryLimitMb} MB
                            </Row>
                            <Row label="Platform Subdomain">
                                <a
                                    href={service.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-mono text-kumo-link hover:underline"
                                >
                                    {service.platformHostname}
                                </a>
                            </Row>
                        </dl>
                    </div>

                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                            Deploy saat push
                        </h2>
                        <p className="mt-1 text-[12px] text-kumo-subtle">
                            Setiap push ke <span className="font-mono">{service.branch}</span> memulai Deployment baru.
                        </p>
                        {can_manage ? (
                            <Form action={`/dashboard/services/${service.id}`} method="patch" className="mt-4">
                                {({ processing }) => (
                                    <div className="flex items-center gap-2.5">
                                        <label
                                            htmlFor="auto-deploy"
                                            className="flex items-center gap-2.5 text-[12.5px] text-kumo-default"
                                        >
                                            <input
                                                id="auto-deploy"
                                                type="checkbox"
                                                name="auto_deploy"
                                                defaultChecked={service.autoDeploy}
                                                className="size-4 rounded border-kumo-focus/25 bg-kumo-elevated"
                                            />
                                            Aktifkan auto-deploy
                                        </label>
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            type="submit"
                                            disabled={processing}
                                            className="ml-auto"
                                        >
                                            Simpan
                                        </Button>
                                    </div>
                                )}
                            </Form>
                        ) : (
                            <p className="mt-4 text-[12.5px] text-kumo-subtle">
                                {service.autoDeploy ? 'Aktif' : 'Nonaktif'}
                            </p>
                        )}
                    </div>
                </section>

                <section className="mt-4 overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
                        <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                            Deployment
                        </h2>
                        <div className="flex items-center gap-3">
                            <span className="text-[12px] text-kumo-subtle">{deployments.length} riwayat</span>
                            {can_deploy && service.status !== 'suspended' && (
                                <Form action={`/dashboard/services/${service.id}/deployments`} method="post">
                                    {({ processing }) => (
                                        <Button variant="primary" type="submit" disabled={processing}>
                                            {processing ? 'Deploying…' : 'Deploy'}
                                        </Button>
                                    )}
                                </Form>
                            )}
                        </div>
                    </div>
                    {deployments.length === 0 ? (
                        <p className="px-5 py-6 text-[12.5px] text-kumo-subtle">
                            Belum ada Deployment. Klik Deploy untuk memulai build pertama.
                        </p>
                    ) : (
                        <div className="mt-3">
                            {deployments.map((deployment) => (
                                <div
                                    key={deployment.id}
                                    className="flex items-center gap-3 border-t border-kumo-hairline px-5 py-2.5"
                                >
                                    <Link
                                        href={`/dashboard/services/${service.id}/deployments/${deployment.id}`}
                                        className="flex min-w-0 flex-1 items-center gap-3 no-underline"
                                    >
                                        <Dot status={deployment.status} />
                                        <span className="w-[90px] text-[12px] text-kumo-default">
                                            {statusLabel(deployment.status)}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-kumo-subtle">
                                            {deployment.commitSha?.slice(0, 8) ?? deployment.id.slice(0, 8)}
                                        </span>
                                        <span className="text-[11.5px] text-kumo-subtle tabular-nums">
                                            {formatTime(deployment.createdAt)}
                                        </span>
                                    </Link>
                                    {can_manage &&
                                        (deployment.status === 'queued' || deployment.status === 'building') && (
                                            <Form
                                                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/cancel`}
                                                method="post"
                                            >
                                                {({ processing }) => (
                                                    <Button
                                                        variant="secondary-destructive"
                                                        size="sm"
                                                        type="submit"
                                                        disabled={processing}
                                                    >
                                                        Batal
                                                    </Button>
                                                )}
                                            </Form>
                                        )}
                                </div>
                            ))}
                        </div>
                    )}
                </section>

                <section className="mt-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                                Environment Variable
                            </h2>
                            <p className="mt-1 text-[12px] text-kumo-subtle">
                                Nilai disegel dan hanya dibuka saat diminta.
                            </p>
                        </div>
                        <LinkButton
                            variant="secondary"
                            size="sm"
                            href={`/dashboard/services/${service.id}/environment-variables`}
                        >
                            Kelola
                        </LinkButton>
                    </div>
                </section>

                <section className="mt-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                                Volume
                            </h2>
                            <p className="mt-1 text-[12px] text-kumo-subtle">
                                Data persisten yang tetap ada di antara Deployment.
                            </p>
                        </div>
                        {volume.volume && (
                            <span className="text-[12px] text-kumo-subtle">
                                {volume.volume.usageMb === null
                                    ? `${volume.volume.sizeMb} MB`
                                    : `${volume.volume.usageMb} / ${volume.volume.sizeMb} MB`}
                            </span>
                        )}
                    </div>

                    {volume.volume === null ? (
                        can_manage ? (
                            <Form
                                action={`/dashboard/services/${service.id}/volume`}
                                method="post"
                                className="mt-4 flex flex-wrap items-end gap-3"
                            >
                                {({ errors, processing }) => (
                                    <>
                                        <label className="block">
                                            <span className="mb-1 block text-[12px] font-medium text-kumo-default">
                                                Mount path
                                            </span>
                                            <input
                                                name="mount_path"
                                                required
                                                placeholder="/data"
                                                aria-invalid={errors.mount_path ? true : undefined}
                                                aria-describedby={errors.mount_path ? 'volume-mount-error' : undefined}
                                                className={`${inputClass} w-[200px] font-mono`}
                                            />
                                            {errors.mount_path && (
                                                <span
                                                    id="volume-mount-error"
                                                    className="mt-1 block text-[11.5px] text-kumo-danger"
                                                >
                                                    {errors.mount_path}
                                                </span>
                                            )}
                                        </label>
                                        <label className="block">
                                            <span className="mb-1 block text-[12px] font-medium text-kumo-default">
                                                Ukuran (MB)
                                            </span>
                                            <input
                                                name="size_mb"
                                                type="number"
                                                min={1}
                                                max={1024}
                                                defaultValue={1024}
                                                className={`${inputClass} w-[120px]`}
                                            />
                                        </label>
                                        <Button variant="primary" type="submit" disabled={processing}>
                                            {processing ? 'Menyimpan…' : 'Tambah Volume'}
                                        </Button>
                                    </>
                                )}
                            </Form>
                        ) : (
                            <p className="mt-3 text-[12.5px] text-kumo-subtle">Belum ada Volume.</p>
                        )
                    ) : (
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-kumo-elevated ring ring-kumo-hairline px-4 py-3">
                            <div>
                                <p className="font-mono text-[13px] text-kumo-strong">{volume.volume.mountPath}</p>
                                <p className="mt-0.5 text-[11.5px] text-kumo-subtle">
                                    {volume.volume.exists
                                        ? 'Docker Volume sudah dibuat'
                                        : 'Dibuat saat Deployment pertama'}
                                </p>
                            </div>
                            {can_manage && (
                                <Button
                                    variant="secondary-destructive"
                                    type="button"
                                    onClick={() => setVolumeDeleteOpen(true)}
                                >
                                    Hapus Volume
                                </Button>
                            )}
                        </div>
                    )}
                </section>

                <section className="mt-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                                Log runtime
                            </h2>
                            <p className="mt-1 text-[12px] text-kumo-subtle">
                                Keluaran container terbaru, diperbarui saat Service berjalan.
                            </p>
                        </div>
                    </div>
                    <div className="mt-3">
                        <LogStream url={`/dashboard/services/${service.id}/logs`} empty="Belum ada log container." />
                    </div>
                </section>

                {service.needsRedeploy && (
                    <Banner
                        className="mt-4"
                        size="sm"
                        variant="alert"
                        description="Ada perubahan konfigurasi yang belum live. Deploy ulang untuk menerapkannya."
                    />
                )}

                {can_manage && (
                    <section className="mt-8 rounded-lg bg-kumo-danger-tint p-5 ring ring-kumo-danger/25">
                        <h2 className="text-[13px] font-semibold text-kumo-danger">Area berbahaya</h2>
                        <p className="mt-1 text-[12.5px] text-kumo-subtle">
                            Menghapus Service menghapus container, Volume, Domain, dan Environment Variable-nya.
                        </p>
                        <Button
                            variant="secondary-destructive"
                            type="button"
                            className="mt-3"
                            onClick={() => setDeleteOpen(true)}
                        >
                            Hapus Service
                        </Button>
                    </section>
                )}
            </ConsoleShell>

            {can_manage && editOpen && (
                <Form
                    action={`/dashboard/services/${service.id}/config`}
                    method="patch"
                    onSuccess={() => setEditOpen(false)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setEditOpen(false)}
                            title="Edit Konfigurasi Service"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        onClick={() => setEditOpen(false)}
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
                            <div className="grid gap-3.5">
                                <Field label="Repository HTTPS" error={errors.repo_url}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="repo_url"
                                            type="url"
                                            required
                                            defaultValue={service.repoUrl}
                                            className={`${inputClass} w-full font-mono`}
                                        />
                                    )}
                                </Field>
                                <div className="grid gap-3.5 sm:grid-cols-2">
                                    <Field label="Branch" error={errors.branch}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="branch"
                                                defaultValue={service.branch}
                                                className={`${inputClass} w-full font-mono`}
                                            />
                                        )}
                                    </Field>
                                    <Field label="Port container" error={errors.container_port}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="container_port"
                                                type="number"
                                                min={1}
                                                max={65535}
                                                defaultValue={service.containerPort}
                                                className={`${inputClass} w-full tabular-nums`}
                                            />
                                        )}
                                    </Field>
                                </div>
                                <div className="grid gap-3.5 sm:grid-cols-2">
                                    <Field label="Dockerfile path" error={errors.dockerfile_path}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="dockerfile_path"
                                                defaultValue={service.dockerfilePath}
                                                className={`${inputClass} w-full font-mono`}
                                            />
                                        )}
                                    </Field>
                                    <Field label="Health path" error={errors.health_path}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="health_path"
                                                placeholder="/health"
                                                defaultValue={service.healthPath ?? ''}
                                                className={`${inputClass} w-full font-mono`}
                                            />
                                        )}
                                    </Field>
                                </div>
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            {deleteOpen && (
                <Form
                    action={`/dashboard/services/${service.id}`}
                    method="delete"
                    onSuccess={() => setDeleteOpen(false)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setDeleteOpen(false)}
                            title="Hapus Service"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        onClick={() => setDeleteOpen(false)}
                                        disabled={processing}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="destructive" type="submit" disabled={processing}>
                                        Hapus Service
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-3">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Ketik <span className="font-mono text-kumo-default">{service.name}</span> untuk
                                    konfirmasi.
                                </p>
                                <input
                                    name="confirmation"
                                    required
                                    placeholder={service.name}
                                    autoFocus
                                    aria-invalid={errors.confirmation ? true : undefined}
                                    aria-describedby={errors.confirmation ? 'service-confirmation-error' : undefined}
                                    className={`${inputClass} w-full ring-kumo-danger`}
                                />
                                {errors.confirmation && (
                                    <p id="service-confirmation-error" className="text-[12px] text-kumo-danger">
                                        {errors.confirmation}
                                    </p>
                                )}
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            <ConfirmModal
                open={volumeDeleteOpen}
                onClose={() => setVolumeDeleteOpen(false)}
                title="Hapus Volume"
                description={volume.volume?.mountPath}
                action={`/dashboard/services/${service.id}/volume`}
                confirmLabel="Hapus Volume"
            >
                <p className="text-[12.5px] text-kumo-subtle">
                    Docker Volume beserta seluruh datanya dihapus permanen dan tidak bisa dipulihkan.
                </p>
            </ConfirmModal>
        </>
    );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <>
            <dt className="text-kumo-subtle">{label}</dt>
            <dd className="text-kumo-default">{children}</dd>
        </>
    );
}

function PowerButton({
    serviceId,
    action,
    label,
    tone,
}: {
    serviceId: string;
    action: 'start' | 'stop' | 'restart';
    label: string;
    tone: 'neutral' | 'danger';
}) {
    const [confirmOpen, setConfirmOpen] = useState(false);
    const endpoint = `/dashboard/services/${serviceId}/${action}`;
    const variant = tone === 'danger' ? 'secondary-destructive' : 'secondary';

    if (action === 'start') {
        return (
            <Form action={endpoint} method="post">
                {({ processing }) => (
                    <Button variant={variant} type="submit" disabled={processing}>
                        {processing ? 'Memproses…' : label}
                    </Button>
                )}
            </Form>
        );
    }

    return (
        <>
            <Button variant={variant} type="button" onClick={() => setConfirmOpen(true)}>
                {label}
            </Button>
            <ConfirmModal
                open={confirmOpen}
                onClose={() => setConfirmOpen(false)}
                title={`${label} Service`}
                action={endpoint}
                method="post"
                confirmLabel={label}
                tone={tone === 'danger' ? 'danger' : 'primary'}
            >
                <p className="text-[12.5px] text-kumo-subtle">
                    {action === 'stop'
                        ? 'Container dihentikan; Service tidak bisa diakses sampai dinyalakan lagi.'
                        : 'Container dijalankan ulang; koneksi aktif akan terputus sesaat.'}
                </p>
            </ConfirmModal>
        </>
    );
}
