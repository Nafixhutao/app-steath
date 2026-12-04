import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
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

const statusLabel: Record<string, string> = {
    not_deployed: 'Belum di-deploy',
    deploying: 'Deploying',
    running: 'Berjalan',
    stopped: 'Berhenti',
    failed: 'Gagal',
    suspended: 'Ditangguhkan',
};

const deploymentStatusLabel: Record<string, string> = {
    queued: 'Antre',
    building: 'Build',
    deploying: 'Deploy',
    running: 'Live',
    failed: 'Gagal',
    cancelled: 'Dibatalkan',
};

function formatTime(value: string) {
    return new Date(value).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
}

const statusDot: Record<string, string> = {
    running: 'bg-emerald-400',
    deploying: 'bg-amber-400',
    failed: 'bg-red-400',
    suspended: 'bg-orange-400',
    stopped: 'bg-zinc-500',
    not_deployed: 'bg-zinc-600',
};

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
                        <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[12px] text-zinc-300">
                            <span className={`size-1.5 rounded-full ${statusDot[service.status] ?? 'bg-zinc-600'}`} />
                            {statusLabel[service.status] ?? service.status}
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
                <div className="mb-5 flex items-center gap-2 text-[12px] text-zinc-500">
                    <Link href="/dashboard/projects" className="no-underline hover:text-zinc-300">
                        Project
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/projects/${project.id}`} className="no-underline hover:text-zinc-300">
                        {project.name}
                    </Link>
                    <span>/</span>
                    <span className="text-zinc-300">{service.name}</span>
                </div>

                <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Konfigurasi</h2>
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
                                <span className="font-mono">{service.healthPath ?? '—'}</span>
                            </Row>
                            <Row label="CPU / RAM">
                                {service.cpuLimit} CPU · {service.memoryLimitMb} MB
                            </Row>
                            <Row label="Platform Subdomain">
                                <a
                                    href={service.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-mono text-[#f9a45c] hover:underline"
                                >
                                    {service.platformHostname}
                                </a>
                            </Row>
                        </dl>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                            Deploy saat push
                        </h2>
                        <p className="mt-1 text-[12px] text-zinc-500">
                            Setiap push ke <span className="font-mono">{service.branch}</span> memulai Deployment baru.
                        </p>
                        {can_manage ? (
                            <Form action={`/dashboard/services/${service.id}`} method="patch" className="mt-4">
                                {({ processing }) => (
                                    <label className="flex items-center gap-2.5 text-[12.5px] text-zinc-300">
                                        <input
                                            type="checkbox"
                                            name="auto_deploy"
                                            defaultChecked={service.autoDeploy}
                                            className="size-4 rounded border-white/20 bg-black/40"
                                        />
                                        Aktifkan auto-deploy
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="ml-auto rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-400 transition hover:text-zinc-100 disabled:opacity-50"
                                        >
                                            Simpan
                                        </button>
                                    </label>
                                )}
                            </Form>
                        ) : (
                            <p className="mt-4 text-[12.5px] text-zinc-400">
                                {service.autoDeploy ? 'Aktif' : 'Nonaktif'}
                            </p>
                        )}
                    </div>
                </section>

                <section className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Deployment</h2>
                        <div className="flex items-center gap-3">
                            <span className="text-[12px] text-zinc-500">{deployments.length} riwayat</span>
                            {can_deploy && service.status !== 'suspended' && (
                                <Form action={`/dashboard/services/${service.id}/deployments`} method="post">
                                    {({ processing }) => (
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="rounded-md bg-[#f6821f] px-3 py-1.5 text-[12px] font-medium text-black transition hover:bg-[#ff9a45] disabled:opacity-50"
                                        >
                                            Deploy
                                        </button>
                                    )}
                                </Form>
                            )}
                        </div>
                    </div>
                    {deployments.length === 0 ? (
                        <p className="px-5 py-6 text-[12.5px] text-zinc-500">
                            Belum ada Deployment. Klik Deploy untuk memulai build pertama.
                        </p>
                    ) : (
                        <div className="mt-3">
                            {deployments.map((deployment) => (
                                <div
                                    key={deployment.id}
                                    className="flex items-center gap-3 border-t border-white/5 px-5 py-2.5"
                                >
                                    <Link
                                        href={`/dashboard/services/${service.id}/deployments/${deployment.id}`}
                                        className="flex min-w-0 flex-1 items-center gap-3 no-underline"
                                    >
                                        <span
                                            className={`size-1.5 rounded-full ${statusDot[deployment.status] ?? 'bg-zinc-600'}`}
                                        />
                                        <span className="w-[90px] text-[12px] text-zinc-300">
                                            {deploymentStatusLabel[deployment.status] ?? deployment.status}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-zinc-500">
                                            {deployment.commitSha?.slice(0, 8) ?? deployment.id.slice(0, 8)}
                                        </span>
                                        <span className="text-[11.5px] text-zinc-500 tabular-nums">
                                            {formatTime(deployment.createdAt)}
                                        </span>
                                    </Link>
                                    {can_deploy &&
                                        (deployment.status === 'queued' || deployment.status === 'building') && (
                                            <Form
                                                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/cancel`}
                                                method="post"
                                            >
                                                {({ processing }) => (
                                                    <button
                                                        type="submit"
                                                        disabled={processing}
                                                        className="rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-400 transition hover:border-red-500/40 hover:text-red-300 disabled:opacity-50"
                                                    >
                                                        Batal
                                                    </button>
                                                )}
                                            </Form>
                                        )}
                                </div>
                            ))}
                        </div>
                    )}
                </section>

                <section className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                                Environment Variable
                            </h2>
                            <p className="mt-1 text-[12px] text-zinc-500">
                                Nilai disegel dan hanya dibuka saat diminta.
                            </p>
                        </div>
                        <Link
                            href={`/dashboard/services/${service.id}/environment-variables`}
                            className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 no-underline transition hover:border-white/20 hover:text-white"
                        >
                            Kelola
                        </Link>
                    </div>
                </section>

                <section className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Volume</h2>
                            <p className="mt-1 text-[12px] text-zinc-500">
                                Data persisten yang tetap ada di antara Deployment.
                            </p>
                        </div>
                        {volume.volume && (
                            <span className="text-[12px] text-zinc-500">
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
                                            <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                                Mount path
                                            </span>
                                            <input
                                                name="mount_path"
                                                required
                                                placeholder="/data"
                                                className="h-[36px] w-[200px] rounded-md border border-white/10 bg-black/40 px-2.5 font-mono text-[13px] text-zinc-100 outline-none focus:border-[#f6821f]"
                                            />
                                            {errors.mount_path && (
                                                <span className="mt-1 block text-[11.5px] text-red-400">
                                                    {errors.mount_path}
                                                </span>
                                            )}
                                        </label>
                                        <label className="block">
                                            <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                                Ukuran (MB)
                                            </span>
                                            <input
                                                name="size_mb"
                                                type="number"
                                                min={1}
                                                max={1024}
                                                defaultValue={1024}
                                                className="h-[36px] w-[120px] rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100 outline-none focus:border-[#f6821f]"
                                            />
                                        </label>
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="h-[36px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                        >
                                            {processing ? 'Menyimpan…' : 'Tambah Volume'}
                                        </button>
                                    </>
                                )}
                            </Form>
                        ) : (
                            <p className="mt-3 text-[12.5px] text-zinc-400">Belum ada Volume.</p>
                        )
                    ) : (
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-white/10 bg-black/20 px-4 py-3">
                            <div>
                                <p className="font-mono text-[13px] text-zinc-100">{volume.volume.mountPath}</p>
                                <p className="mt-0.5 text-[11.5px] text-zinc-500">
                                    {volume.volume.exists
                                        ? 'Docker Volume sudah dibuat'
                                        : 'Dibuat saat Deployment pertama'}
                                </p>
                            </div>
                            {can_manage && (
                                <Form
                                    action={`/dashboard/services/${service.id}/volume`}
                                    method="delete"
                                    onSubmit={(event) => {
                                        if (
                                            !window.confirm(
                                                'Hapus Volume beserta seluruh datanya? Tindakan ini tidak bisa dibatalkan.',
                                            )
                                        ) {
                                            event.preventDefault();
                                        }
                                    }}
                                >
                                    {({ processing }) => (
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="rounded-md border border-red-500/30 px-3 py-1.5 text-[12px] text-red-300 transition hover:bg-red-500/10 disabled:opacity-50"
                                        >
                                            Hapus Volume
                                        </button>
                                    )}
                                </Form>
                            )}
                        </div>
                    )}
                </section>

                <section className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                                Log runtime
                            </h2>
                            <p className="mt-1 text-[12px] text-zinc-500">
                                Keluaran container terbaru, diperbarui saat Service berjalan.
                            </p>
                        </div>
                    </div>
                    <div className="mt-3">
                        <LogStream url={`/dashboard/services/${service.id}/logs`} empty="Belum ada log container." />
                    </div>
                </section>

                {service.needsRedeploy && (
                    <p className="mt-4 rounded-md border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        Ada perubahan konfigurasi yang belum live. Deploy ulang untuk menerapkannya.
                    </p>
                )}

                {can_manage && (
                    <section className="mt-8 rounded-xl border border-red-500/20 bg-red-500/[0.03] p-5">
                        <h2 className="text-[13px] font-semibold text-red-300">Area berbahaya</h2>
                        <p className="mt-1 text-[12.5px] text-zinc-500">
                            Menghapus Service menghapus container, Volume, Domain, dan Environment Variable-nya.
                        </p>
                        <button
                            type="button"
                            onClick={() => setDeleteOpen(true)}
                            className="mt-3 rounded-md border border-red-500/30 px-3 py-1.5 text-[12.5px] text-red-300 transition hover:bg-red-500/10"
                        >
                            Hapus Service
                        </button>
                    </section>
                )}
            </ConsoleShell>

            {deleteOpen && (
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16">
                    <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#101214] shadow-2xl">
                        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                            <h2 className="text-[14px] font-semibold">Hapus Service</h2>
                            <button
                                type="button"
                                onClick={() => setDeleteOpen(false)}
                                className="text-zinc-500 hover:text-zinc-200"
                                aria-label="Tutup"
                            >
                                ✕
                            </button>
                        </div>
                        <Form
                            action={`/dashboard/services/${service.id}`}
                            method="delete"
                            onSuccess={() => setDeleteOpen(false)}
                        >
                            {({ errors, processing }) => (
                                <>
                                    <div className="space-y-3 px-5 py-5">
                                        <p className="text-[12.5px] text-zinc-400">
                                            Ketik <span className="font-mono text-zinc-200">{service.name}</span> untuk
                                            konfirmasi.
                                        </p>
                                        <input
                                            name="confirmation"
                                            required
                                            placeholder={service.name}
                                            autoFocus
                                            className="h-[36px] w-full rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] outline-none focus:border-red-400"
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
                                            Hapus Service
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

function Row({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <>
            <dt className="text-zinc-500">{label}</dt>
            <dd className="text-zinc-200">{children}</dd>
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
    const className =
        tone === 'danger'
            ? 'rounded-md border border-red-500/30 px-3 py-1.5 text-[12px] text-red-300 transition hover:bg-red-500/10 disabled:opacity-50'
            : 'rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-50';

    return (
        <Form
            action={`/dashboard/services/${serviceId}/${action}`}
            method="post"
            onSubmit={(event) => {
                if (action !== 'start' && !window.confirm(`${label} Service ini?`)) {
                    event.preventDefault();
                }
            }}
        >
            {({ processing }) => (
                <button type="submit" disabled={processing} className={className}>
                    {processing ? 'Memproses…' : label}
                </button>
            )}
        </Form>
    );
}
