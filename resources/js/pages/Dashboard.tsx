import { LinkButton } from '@cloudflare/kumo';
import { Head, Link, usePoll } from '@inertiajs/react';
import { Plus } from '@phosphor-icons/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../components/console-shell';
import { Dot, Empty, statusLabel } from '../components/ui';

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

function formatTime(value: string | null): string {
    if (!value) return 'belum ada';
    return new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
    return (
        <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line px-4 py-3.5">
            <p className="text-[11.5px] tracking-wide text-kumo-subtle uppercase">{label}</p>
            <p className="mt-1 text-[22px] font-semibold tracking-tight text-kumo-strong tabular-nums">{value}</p>
            {hint && <p className="mt-0.5 text-[11.5px] text-kumo-subtle">{hint}</p>}
        </div>
    );
}

function Meter({ label, value, limit, unit }: { label: string; value: number | null; limit: number; unit: string }) {
    if (value === null) {
        return (
            <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12.5px] text-kumo-subtle">{label}</span>
                <span className="text-[11.5px] text-kumo-subtle">Belum diukur</span>
            </div>
        );
    }

    const percent = limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : 0;
    const tone = percent >= 90 ? 'bg-kumo-danger' : percent >= 70 ? 'bg-kumo-warning' : 'bg-kumo-brand';

    return (
        <div>
            <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12.5px] text-kumo-subtle">{label}</span>
                <span className="font-mono text-[11.5px] text-kumo-subtle tabular-nums">
                    {value} / {limit} {unit}
                </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-kumo-tint">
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

    usePoll(15000, { only: ['usage', 'projects', 'recent_deployments'] });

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
                        <LinkButton href="/dashboard/projects" variant="primary" icon={Plus}>
                            Project baru
                        </LinkButton>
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
                    <section className="overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                        <div className="flex items-center justify-between border-b border-kumo-line px-5 py-3">
                            <h2 className="text-[13.5px] font-medium text-kumo-default">Deployment terakhir</h2>
                            <Link
                                href="/dashboard/services"
                                className="text-[12px] text-kumo-subtle no-underline transition hover:text-kumo-default"
                            >
                                Semua Service
                            </Link>
                        </div>

                        {recent_deployments.length === 0 ? (
                            <Empty
                                title="Belum ada Deployment"
                                hint="Buat Service lalu jalankan deploy pertama dari halaman Service."
                                compact
                            />
                        ) : (
                            <div className="divide-y divide-kumo-hairline">
                                {recent_deployments.map((deployment) => {
                                    return (
                                        <Link
                                            key={deployment.id}
                                            href={`/dashboard/services/${deployment.serviceId}/deployments/${deployment.id}`}
                                            className="flex items-center gap-3 px-5 py-3 no-underline transition hover:bg-kumo-tint"
                                        >
                                            <Dot status={deployment.status} />
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate text-[13px] font-medium text-kumo-default">
                                                    {deployment.serviceName}
                                                </p>
                                                <p className="truncate text-[11.5px] text-kumo-subtle">
                                                    {deployment.projectName}
                                                    {deployment.commitSha
                                                        ? ` · ${deployment.commitSha.slice(0, 7)}`
                                                        : ''}
                                                </p>
                                            </div>
                                            <div className="shrink-0 text-right">
                                                <p className="text-[12px] font-medium text-kumo-default">
                                                    {statusLabel(deployment.status)}
                                                </p>
                                                <p className="text-[11px] text-kumo-subtle">
                                                    {formatTime(deployment.createdAt)}
                                                </p>
                                            </div>
                                        </Link>
                                    );
                                })}
                            </div>
                        )}
                    </section>

                    <section className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <h2 className="text-[13.5px] font-medium text-kumo-default">Kapasitas</h2>
                        <p className="mt-0.5 text-[11.5px] text-kumo-subtle">Pemakaian terakhir dari Node Agent.</p>

                        <div className="mt-4 space-y-3.5">
                            <Meter
                                label="CPU"
                                value={usage.totals.cpu === null ? null : Number(usage.totals.cpu.toFixed(2))}
                                limit={Number(
                                    (usage.limits.cpuPerService * Math.max(1, usage.counts.services.used)).toFixed(2),
                                )}
                                unit="vCPU"
                            />
                            <Meter
                                label="Memori"
                                value={usage.totals.memoryMb}
                                limit={usage.limits.memoryMbPerService * Math.max(1, usage.counts.services.used)}
                                unit="MB"
                            />
                            <Meter
                                label="Volume"
                                value={usage.totals.volumeMb}
                                limit={usage.limits.volumeMbPerService * Math.max(1, usage.counts.services.used)}
                                unit="MB"
                            />
                            <Meter
                                label="Database"
                                value={usage.totals.databaseMb}
                                limit={usage.limits.databaseStorageMb * Math.max(1, usage.counts.databases)}
                                unit="MB"
                            />
                        </div>
                    </section>
                </div>

                <section className="mt-6">
                    <div className="mb-3 flex items-end justify-between gap-3">
                        <div>
                            <h2 className="text-[13.5px] font-medium text-kumo-default">Project</h2>
                            <p className="text-[11.5px] text-kumo-subtle">
                                Satu Project menampung Service, Database, dan Domain.
                            </p>
                        </div>
                        <Link
                            href="/dashboard/projects"
                            className="text-[12px] text-kumo-subtle no-underline transition hover:text-kumo-default"
                        >
                            Lihat semua
                        </Link>
                    </div>

                    {projects.length === 0 ? (
                        <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                            <Empty
                                title="Belum ada Project"
                                hint="Mulai dengan membuat Project, lalu tambahkan Service dari repository Git."
                                action={
                                    can_manage ? (
                                        <LinkButton href="/dashboard/projects" variant="primary" icon={Plus}>
                                            Project baru
                                        </LinkButton>
                                    ) : undefined
                                }
                            />
                        </div>
                    ) : (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {projects.map((project) => (
                                <Link
                                    key={project.id}
                                    href={`/dashboard/projects/${project.id}`}
                                    className="group rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-4 no-underline transition hover:bg-kumo-tint"
                                >
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <h3 className="truncate text-[13.5px] font-medium text-kumo-strong">
                                                {project.name}
                                            </h3>
                                            <p className="truncate font-mono text-[11.5px] text-kumo-subtle">
                                                {project.slug}
                                            </p>
                                        </div>
                                        <span
                                            className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                                project.status === 'active'
                                                    ? 'bg-kumo-success-tint text-kumo-success'
                                                    : 'bg-kumo-tint text-kumo-subtle'
                                            }`}
                                        >
                                            {project.status === 'active' ? 'Aktif' : 'Kosong'}
                                        </span>
                                    </div>
                                    <p className="mt-3 text-[11.5px] text-kumo-subtle">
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
