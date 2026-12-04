import { Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../components/console-shell';

interface Count {
    used: number;
    limit: number;
}

interface OrganizationUsage {
    counts: {
        projects: Count;
        services: Count;
        databases: number;
    };
    totals: {
        cpu: number | null;
        memoryMb: number | null;
        volumeMb: number | null;
        databaseMb: number | null;
    };
    limits: {
        projectsPerOrganization: number;
        servicesPerOrganization: number;
        databasesPerProject: number;
        cpuPerService: number;
        memoryMbPerService: number;
        volumeMbPerService: number;
        databaseStorageMb: number;
    };
    services: { status: string }[];
}

interface ProjectSummary {
    id: string;
    name: string;
    slug: string;
    serviceCount: number;
    databaseCount: number;
    status: 'empty' | 'active';
}

interface RecentDeployment {
    id: string;
    serviceId: string;
    serviceName: string;
    projectName: string;
    status: string;
    commitSha: string | null;
    errorMessage: string | null;
    createdAt: string;
    finishedAt: string | null;
}

const deploymentStatus: Record<string, { label: string; dot: string; text: string }> = {
    queued: { label: 'Menunggu', dot: 'bg-zinc-400', text: 'text-zinc-300' },
    building: { label: 'Building', dot: 'bg-sky-400', text: 'text-sky-300' },
    deploying: { label: 'Deploying', dot: 'bg-amber-400', text: 'text-amber-300' },
    running: { label: 'Berjalan', dot: 'bg-emerald-400', text: 'text-emerald-300' },
    failed: { label: 'Gagal', dot: 'bg-red-400', text: 'text-red-300' },
    cancelled: { label: 'Dibatalkan', dot: 'bg-zinc-500', text: 'text-zinc-400' },
};

function formatTime(value: string | null): string {
    if (!value) return '—';
    return new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3.5">
            <p className="text-[11.5px] tracking-wide text-zinc-500 uppercase">{label}</p>
            <p className="mt-1 text-[22px] font-semibold tracking-tight text-zinc-100 tabular-nums">{value}</p>
            {hint && <p className="mt-0.5 text-[11.5px] text-zinc-500">{hint}</p>}
        </div>
    );
}

function Meter({ label, value, limit, unit }: { label: string; value: number; limit: number; unit: string }) {
    const percent = limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : 0;
    const tone = percent >= 90 ? 'bg-red-400' : percent >= 70 ? 'bg-amber-400' : 'bg-[#f6821f]';

    return (
        <div>
            <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12.5px] text-zinc-400">{label}</span>
                <span className="font-mono text-[11.5px] text-zinc-500 tabular-nums">
                    {value} / {limit} {unit}
                </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                <div className={`h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} />
            </div>
        </div>
    );
}

export default function Dashboard({
    user,
    organization,
    member,
    usage,
    projects,
    recent_deployments,
    can_manage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    usage: OrganizationUsage;
    projects: ProjectSummary[];
    recent_deployments: RecentDeployment[];
    can_manage: boolean;
}) {
    const runningServices = usage.services.filter((service) => service.status === 'running').length;
    const serviceLimit = usage.counts.services.limit;
    const databaseLimit = Math.max(1, usage.counts.projects.used * usage.limits.databasesPerProject);

    return (
        <>
            <Head title="Ringkasan" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Ringkasan"
                description={`Kondisi ${organization.name} dalam satu tampilan.`}
                actions={
                    can_manage ? (
                        <Link
                            href="/dashboard/projects"
                            className="inline-flex min-h-[34px] items-center gap-2 rounded-md bg-[#f6821f] px-3.5 py-2 text-[13px] font-medium text-[#07130d] no-underline transition hover:bg-[#f9a45c]"
                        >
                            <span className="text-[16px] leading-none">+</span>
                            Project baru
                        </Link>
                    ) : undefined
                }
            >
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Stat
                        label="Project"
                        value={`${usage.counts.projects.used} / ${usage.limits.projectsPerOrganization}`}
                        hint="Project di Organization ini"
                    />
                    <Stat
                        label="Service"
                        value={`${usage.counts.services.used} / ${serviceLimit}`}
                        hint={`${runningServices} berjalan`}
                    />
                    <Stat
                        label="Database"
                        value={`${usage.counts.databases} / ${databaseLimit}`}
                        hint="Database terkelola"
                    />
                    <Stat
                        label="Service berjalan"
                        value={String(runningServices)}
                        hint={
                            runningServices === usage.counts.services.used
                                ? 'Semua Service aktif'
                                : 'Ada Service berhenti'
                        }
                    />
                </div>

                <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                    <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
                            <h2 className="text-[13.5px] font-medium text-zinc-200">Deployment terakhir</h2>
                            <Link
                                href="/dashboard/services"
                                className="text-[12px] text-zinc-500 no-underline transition hover:text-zinc-300"
                            >
                                Semua Service
                            </Link>
                        </div>

                        {recent_deployments.length === 0 ? (
                            <div className="px-5 py-10 text-center">
                                <p className="text-[13px] text-zinc-400">Belum ada Deployment.</p>
                                <p className="mt-1 text-[12px] text-zinc-500">
                                    Buat Service lalu jalankan deploy pertama dari halaman Service.
                                </p>
                            </div>
                        ) : (
                            <div className="divide-y divide-white/[0.06]">
                                {recent_deployments.map((deployment) => {
                                    const status = deploymentStatus[deployment.status] ?? {
                                        label: deployment.status,
                                        dot: 'bg-zinc-500',
                                        text: 'text-zinc-300',
                                    };

                                    return (
                                        <Link
                                            key={deployment.id}
                                            href={`/dashboard/services/${deployment.serviceId}/deployments/${deployment.id}`}
                                            className="flex items-center gap-3 px-5 py-3 no-underline transition hover:bg-white/[0.03]"
                                        >
                                            <span className={`size-1.5 shrink-0 rounded-full ${status.dot}`} />
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate text-[13px] font-medium text-zinc-200">
                                                    {deployment.serviceName}
                                                </p>
                                                <p className="truncate text-[11.5px] text-zinc-500">
                                                    {deployment.projectName}
                                                    {deployment.commitSha
                                                        ? ` · ${deployment.commitSha.slice(0, 7)}`
                                                        : ''}
                                                </p>
                                            </div>
                                            <div className="shrink-0 text-right">
                                                <p className={`text-[12px] font-medium ${status.text}`}>
                                                    {status.label}
                                                </p>
                                                <p className="text-[11px] text-zinc-500">
                                                    {formatTime(deployment.createdAt)}
                                                </p>
                                            </div>
                                        </Link>
                                    );
                                })}
                            </div>
                        )}
                    </section>

                    <section className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13.5px] font-medium text-zinc-200">Kapasitas</h2>
                        <p className="mt-0.5 text-[11.5px] text-zinc-500">Pemakaian terakhir dari Node Agent.</p>

                        <div className="mt-4 space-y-3.5">
                            <Meter
                                label="CPU"
                                value={Number((usage.totals.cpu ?? 0).toFixed(2))}
                                limit={Number(
                                    (usage.limits.cpuPerService * Math.max(1, usage.counts.services.used)).toFixed(2),
                                )}
                                unit="vCPU"
                            />
                            <Meter
                                label="Memori"
                                value={usage.totals.memoryMb ?? 0}
                                limit={usage.limits.memoryMbPerService * Math.max(1, usage.counts.services.used)}
                                unit="MB"
                            />
                            <Meter
                                label="Volume"
                                value={usage.totals.volumeMb ?? 0}
                                limit={usage.limits.volumeMbPerService * Math.max(1, usage.counts.services.used)}
                                unit="MB"
                            />
                            <Meter
                                label="Database"
                                value={usage.totals.databaseMb ?? 0}
                                limit={usage.limits.databaseStorageMb * Math.max(1, usage.counts.databases)}
                                unit="MB"
                            />
                        </div>
                    </section>
                </div>

                <section className="mt-6">
                    <div className="mb-3 flex items-end justify-between gap-3">
                        <div>
                            <h2 className="text-[13.5px] font-medium text-zinc-200">Project</h2>
                            <p className="text-[11.5px] text-zinc-500">
                                Satu Project menampung Service, Database, dan Domain.
                            </p>
                        </div>
                        <Link
                            href="/dashboard/projects"
                            className="text-[12px] text-zinc-500 no-underline transition hover:text-zinc-300"
                        >
                            Lihat semua
                        </Link>
                    </div>

                    {projects.length === 0 ? (
                        <div className="rounded-xl border border-white/10 bg-white/[0.02] px-6 py-12 text-center">
                            <h3 className="text-[14px] font-medium text-zinc-200">Belum ada Project</h3>
                            <p className="mx-auto mt-1.5 max-w-md text-[12.5px] text-zinc-500">
                                Mulai dengan membuat Project, lalu tambahkan Service dari repository Git.
                            </p>
                            {can_manage && (
                                <Link
                                    href="/dashboard/projects"
                                    className="mt-4 inline-flex items-center gap-2 rounded-md bg-[#f6821f] px-3.5 py-2 text-[13px] font-medium text-[#07130d] no-underline transition hover:bg-[#f9a45c]"
                                >
                                    <span className="text-[16px] leading-none">+</span>
                                    Project baru
                                </Link>
                            )}
                        </div>
                    ) : (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {projects.map((project) => (
                                <Link
                                    key={project.id}
                                    href={`/dashboard/projects/${project.id}`}
                                    className="group rounded-xl border border-white/10 bg-white/[0.02] p-4 no-underline transition hover:border-white/20 hover:bg-white/[0.04]"
                                >
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <h3 className="truncate text-[13.5px] font-medium text-zinc-100">
                                                {project.name}
                                            </h3>
                                            <p className="truncate font-mono text-[11.5px] text-zinc-500">
                                                {project.slug}
                                            </p>
                                        </div>
                                        <span
                                            className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                                project.status === 'active'
                                                    ? 'bg-emerald-400/10 text-emerald-300'
                                                    : 'bg-white/[0.06] text-zinc-400'
                                            }`}
                                        >
                                            {project.status === 'active' ? 'Aktif' : 'Kosong'}
                                        </span>
                                    </div>
                                    <p className="mt-3 text-[11.5px] text-zinc-500">
                                        {project.serviceCount} Service · {project.databaseCount} Database
                                    </p>
                                </Link>
                            ))}
                        </div>
                    )}
                </section>
            </ConsoleShell>
        </>
    );
}
