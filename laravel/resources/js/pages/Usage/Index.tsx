import { Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface Count {
    used: number;
    limit: number;
}

interface ProjectUsage {
    id: string;
    name: string;
    serviceCount: number;
    serviceLimit: number;
    databaseCount: number;
    databaseLimit: number;
}

interface ServiceUsage {
    id: string;
    name: string;
    projectId: string;
    projectName: string;
    status: string;
    cpuUsage: number | null;
    cpuLimit: number;
    memoryUsageMb: number | null;
    memoryLimitMb: number;
    volumeUsageMb: number | null;
    volumeLimitMb: number;
}

interface DatabaseUsage {
    id: string;
    projectId: string;
    projectName: string;
    engine: string;
    version: string;
    status: string;
    usageMb: number | null;
    storageLimitMb: number;
    overQuota: boolean;
}

interface Limits {
    projectsPerOrganization: number;
    servicesPerProject: number;
    servicesPerOrganization: number;
    databasesPerProject: number;
    cpuPerService: number;
    memoryMbPerService: number;
    volumeMbPerService: number;
    databaseStorageMb: number;
    buildConcurrencyPerNode: number;
    logRetentionDays: number;
}

interface OrganizationUsage {
    capturedAt: string | null;
    limits: Limits;
    counts: { projects: Count; services: Count; databases: number };
    totals: {
        cpu: number | null;
        memoryMb: number | null;
        volumeMb: number | null;
        databaseMb: number | null;
    };
    projects: ProjectUsage[];
    services: ServiceUsage[];
    databases: DatabaseUsage[];
}

function Meter({ used, limit }: { used: number; limit: number }) {
    const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;

    return (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div
                className={`h-full rounded-full ${percent >= 100 ? 'bg-red-400' : percent >= 75 ? 'bg-amber-400' : 'bg-[#f6821f]'}`}
                style={{ width: `${percent}%` }}
            />
        </div>
    );
}

const statusLabel: Record<string, string> = {
    not_deployed: 'Belum di-deploy',
    deploying: 'Deploying',
    running: 'Berjalan',
    stopped: 'Berhenti',
    failed: 'Gagal',
    suspended: 'Ditangguhkan',
};

export default function UsageIndex({
    user,
    organization,
    member,
    usage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    usage: OrganizationUsage;
}) {
    return (
        <>
            <Head title="Usage" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Usage"
                description={
                    usage.capturedAt
                        ? `Pengukuran terakhir ${new Date(usage.capturedAt).toLocaleString('id-ID')}`
                        : 'Hitungan langsung dari basis data; angka CPU/RAM menunggu Node Agent (Fase 3)'
                }
            >
                <section className="grid gap-3 sm:grid-cols-3">
                    <Card
                        label="Project"
                        value={`${usage.counts.projects.used} / ${usage.counts.projects.limit}`}
                        used={usage.counts.projects.used}
                        limit={usage.counts.projects.limit}
                    />
                    <Card
                        label="Service"
                        value={`${usage.counts.services.used} / ${usage.counts.services.limit}`}
                        used={usage.counts.services.used}
                        limit={usage.counts.services.limit}
                    />
                    <Card
                        label="Database"
                        value={`${usage.counts.databases}`}
                        used={usage.counts.databases}
                        limit={usage.counts.databases + 1}
                    />
                </section>

                <section className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                    <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Batas Resource</h2>
                    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-[12px] sm:grid-cols-5">
                        <Limit label="Project / Org" value={usage.limits.projectsPerOrganization} />
                        <Limit label="Service / Project" value={usage.limits.servicesPerProject} />
                        <Limit label="Service / Org" value={usage.limits.servicesPerOrganization} />
                        <Limit label="CPU / Service" value={`${usage.limits.cpuPerService}`} />
                        <Limit label="RAM / Service" value={`${usage.limits.memoryMbPerService} MB`} />
                        <Limit label="Volume / Service" value={`${usage.limits.volumeMbPerService} MB`} />
                        <Limit label="Database" value={`${usage.limits.databaseStorageMb} MB`} />
                        <Limit label="Build / Node" value={usage.limits.buildConcurrencyPerNode} />
                        <Limit label="Log" value={`${usage.limits.logRetentionDays} hari`} />
                    </dl>
                </section>

                <section className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    <h2 className="px-4 pt-4 text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                        Project
                    </h2>
                    <div className="mt-2">
                        {usage.projects.map((project) => (
                            <div
                                key={project.id}
                                className="flex items-center gap-3 border-t border-white/5 px-4 py-2.5"
                            >
                                <Link
                                    href={`/dashboard/projects/${project.id}`}
                                    className="min-w-0 flex-1 truncate text-[13px] text-zinc-200 no-underline hover:text-white"
                                >
                                    {project.name}
                                </Link>
                                <span className="text-[11.5px] text-zinc-500 tabular-nums">
                                    {project.serviceCount}/{project.serviceLimit} Service · {project.databaseCount}/
                                    {project.databaseLimit} Database
                                </span>
                            </div>
                        ))}
                        {usage.projects.length === 0 && (
                            <p className="px-4 py-6 text-[12.5px] text-zinc-500">Belum ada Project.</p>
                        )}
                    </div>
                </section>

                <section className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    <h2 className="px-4 pt-4 text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                        Service
                    </h2>
                    <div className="mt-2">
                        {usage.services.map((service) => (
                            <div
                                key={service.id}
                                className="flex flex-wrap items-center gap-3 border-t border-white/5 px-4 py-2.5"
                            >
                                <Link
                                    href={`/dashboard/services/${service.id}`}
                                    className="min-w-0 flex-1 truncate text-[13px] text-zinc-200 no-underline hover:text-white"
                                >
                                    {service.name}
                                </Link>
                                <span className="text-[11.5px] text-zinc-500">{service.projectName}</span>
                                <span className="text-[11.5px] text-zinc-400">
                                    {statusLabel[service.status] ?? service.status}
                                </span>
                                <span className="text-[11.5px] text-zinc-500 tabular-nums">
                                    CPU {service.cpuUsage ?? '—'}/{service.cpuLimit} · RAM{' '}
                                    {service.memoryUsageMb ?? '—'}/{service.memoryLimitMb} MB
                                </span>
                            </div>
                        ))}
                        {usage.services.length === 0 && (
                            <p className="px-4 py-6 text-[12.5px] text-zinc-500">Belum ada Service.</p>
                        )}
                    </div>
                </section>

                <section className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    <h2 className="px-4 pt-4 text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                        Database
                    </h2>
                    <div className="mt-2">
                        {usage.databases.map((database) => (
                            <div
                                key={database.id}
                                className="flex flex-wrap items-center gap-3 border-t border-white/5 px-4 py-2.5"
                            >
                                <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-200">
                                    {database.projectName}
                                </span>
                                <span className="text-[11.5px] text-zinc-400">
                                    {database.engine} {database.version}
                                </span>
                                <span className="text-[11.5px] text-zinc-500">{database.status}</span>
                                <span className="text-[11.5px] text-zinc-500 tabular-nums">
                                    {database.usageMb ?? '—'}/{database.storageLimitMb} MB
                                </span>
                            </div>
                        ))}
                        {usage.databases.length === 0 && (
                            <p className="px-4 py-6 text-[12.5px] text-zinc-500">Belum ada Database.</p>
                        )}
                    </div>
                </section>
            </ConsoleShell>
        </>
    );
}

function Card({ label, value, used, limit }: { label: string; value: string; used: number; limit: number }) {
    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <p className="text-[11.5px] tracking-wide text-zinc-500 uppercase">{label}</p>
            <p className="mt-1 text-[20px] font-semibold tabular-nums">{value}</p>
            <Meter used={used} limit={limit} />
        </div>
    );
}

function Limit({ label, value }: { label: string; value: string | number }) {
    return (
        <div>
            <dt className="text-zinc-500">{label}</dt>
            <dd className="text-zinc-200 tabular-nums">{value}</dd>
        </div>
    );
}
