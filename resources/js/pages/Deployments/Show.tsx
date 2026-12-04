import { Form, Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import LogStream from '../../components/log-stream';

interface ServiceSummary {
    id: string;
    name: string;
}

interface ProjectSummary {
    id: string;
    name: string;
}

interface DeploymentSummary {
    id: string;
    serviceId: string;
    status: string;
    commitSha: string | null;
    imageRef: string | null;
    errorMessage: string | null;
    createdBy: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    createdAt: string;
}

const statusLabel: Record<string, string> = {
    queued: 'Antre',
    building: 'Build',
    deploying: 'Deploy',
    running: 'Live',
    failed: 'Gagal',
    cancelled: 'Dibatalkan',
};

const statusDot: Record<string, string> = {
    running: 'bg-emerald-400',
    deploying: 'bg-amber-400',
    building: 'bg-amber-400',
    queued: 'bg-zinc-500',
    failed: 'bg-red-400',
    cancelled: 'bg-zinc-600',
};

function formatTime(value: string | null) {
    if (!value) return '—';
    return new Date(value).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function duration(deployment: DeploymentSummary) {
    if (!deployment.startedAt || !deployment.finishedAt) return '—';
    const ms = new Date(deployment.finishedAt).getTime() - new Date(deployment.startedAt).getTime();
    if (ms < 1000) return `${Math.max(0, ms)} ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(1)} detik`;
    return `${Math.floor(ms / 60_000)} menit ${Math.round((ms % 60_000) / 1000)} detik`;
}

export default function DeploymentShow({
    user,
    organization,
    member,
    service,
    project,
    deployment,
    can_deploy,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    service: ServiceSummary;
    project: ProjectSummary;
    deployment: DeploymentSummary;
    can_deploy: boolean;
}) {
    const isActive =
        deployment.status === 'queued' || deployment.status === 'building' || deployment.status === 'deploying';

    return (
        <>
            <Head title={`Deployment ${deployment.id.slice(0, 8)}`} />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title={`Deployment ${deployment.id.slice(0, 8)}`}
                description={`${project.name} / ${service.name}`}
                actions={
                    <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[12px] text-zinc-300">
                            <span
                                className={`size-1.5 rounded-full ${statusDot[deployment.status] ?? 'bg-zinc-600'}`}
                            />
                            {statusLabel[deployment.status] ?? deployment.status}
                        </span>
                        {can_deploy && (deployment.status === 'queued' || deployment.status === 'building') && (
                            <Form
                                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/cancel`}
                                method="post"
                            >
                                {({ processing }) => (
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-400 transition hover:border-red-500/40 hover:text-red-300 disabled:opacity-50"
                                    >
                                        Batalkan
                                    </button>
                                )}
                            </Form>
                        )}
                        {can_deploy && !isActive && (
                            <Form
                                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/redeploy`}
                                method="post"
                            >
                                {({ processing }) => (
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
                                    >
                                        Redeploy
                                    </button>
                                )}
                            </Form>
                        )}
                        {can_deploy && !isActive && deployment.imageRef && (
                            <Form
                                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/rollback`}
                                method="post"
                                onSubmit={(event) => {
                                    if (!window.confirm('Jalankan lagi image Deployment ini tanpa build ulang?')) {
                                        event.preventDefault();
                                    }
                                }}
                            >
                                {({ processing }) => (
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-md border border-amber-500/30 px-3 py-1.5 text-[12px] text-amber-300 transition hover:bg-amber-500/10 disabled:opacity-50"
                                    >
                                        Rollback
                                    </button>
                                )}
                            </Form>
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
                    <Link href={`/dashboard/services/${service.id}`} className="no-underline hover:text-zinc-300">
                        {service.name}
                    </Link>
                    <span>/</span>
                    <span className="text-zinc-300">Deployment</span>
                </div>

                {deployment.errorMessage && (
                    <div className="mb-4 rounded-md border border-red-500/25 bg-red-500/10 px-4 py-3 text-[12.5px] text-red-200">
                        {deployment.errorMessage}
                    </div>
                )}

                <section className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                    <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-3 text-[12.5px]">
                        <dt className="text-zinc-500">Status</dt>
                        <dd className="text-zinc-200">{statusLabel[deployment.status] ?? deployment.status}</dd>
                        <dt className="text-zinc-500">Commit</dt>
                        <dd className="font-mono text-zinc-200">{deployment.commitSha ?? '—'}</dd>
                        <dt className="text-zinc-500">Image</dt>
                        <dd className="font-mono text-[11.5px] break-all text-zinc-400">
                            {deployment.imageRef ?? '—'}
                        </dd>
                        <dt className="text-zinc-500">Dibuat</dt>
                        <dd className="text-zinc-200">{formatTime(deployment.createdAt)}</dd>
                        <dt className="text-zinc-500">Mulai</dt>
                        <dd className="text-zinc-200">{formatTime(deployment.startedAt)}</dd>
                        <dt className="text-zinc-500">Selesai</dt>
                        <dd className="text-zinc-200">{formatTime(deployment.finishedAt)}</dd>
                        <dt className="text-zinc-500">Durasi</dt>
                        <dd className="text-zinc-200 tabular-nums">{duration(deployment)}</dd>
                    </dl>
                </section>

                <section className="mt-4">
                    <div className="mb-3">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Log build</h2>
                        <p className="mt-1 text-[12px] text-zinc-500">
                            Diputar ulang dari awal lalu berlanjut selama build berjalan.
                        </p>
                    </div>
                    <LogStream
                        url={`/dashboard/services/${service.id}/deployments/${deployment.id}/logs`}
                        event="build"
                        live={isActive}
                        empty="Build ini tidak punya log, misalnya karena dibuat lewat rollback."
                        height="h-[360px]"
                    />
                </section>
            </ConsoleShell>
        </>
    );
}
