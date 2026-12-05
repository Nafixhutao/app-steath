import { Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { statusLabel } from '../../components/ui';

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
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-kumo-tint">
            <div
                className={`h-full rounded-full ${percent >= 100 ? 'bg-kumo-danger' : percent >= 75 ? 'bg-kumo-warning' : 'bg-kumo-brand'}`}
                style={{ width: `${percent}%` }}
            />
        </div>
    );
}

function serviceStatusLabel(status: string): string {
    return status === 'not_deployed' ? 'Belum di-deploy' : statusLabel(status);
}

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
                        : 'Hitungan langsung dari basis data. Angka CPU/RAM belum tersedia.'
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
                    <Card label="Database" value={`${usage.counts.databases}`} />
                </section>

                <section className="mt-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                    <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                        Batas Resource
                    </h2>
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

                <section className="mt-4 overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    <h2 className="px-4 pt-4 text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                        Project
                    </h2>
                    <div className="mt-2">
                        {usage.projects.map((project) => (
                            <div
                                key={project.id}
                                className="flex items-center gap-3 border-t border-kumo-hairline px-4 py-2.5"
                            >
                                <Link
                                    href={`/dashboard/projects/${project.id}`}
                                    className="min-w-0 flex-1 truncate text-[13px] text-kumo-default no-underline hover:text-kumo-strong"
                                >
                                    {project.name}
                                </Link>
                                <span className="text-[11.5px] text-kumo-subtle tabular-nums">
                                    {project.serviceCount}/{project.serviceLimit} Service · {project.databaseCount}/
                                    {project.databaseLimit} Database
                                </span>
                            </div>
                        ))}
                        {usage.projects.length === 0 && (
                            <p className="px-4 py-6 text-[12.5px] text-kumo-subtle">Belum ada Project.</p>
                        )}
                    </div>
                </section>

                <section className="mt-4 overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    <h2 className="px-4 pt-4 text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                        Service
                    </h2>
                    <div className="mt-2">
                        {usage.services.map((service) => (
                            <div
                                key={service.id}
                                className="flex flex-wrap items-center gap-3 border-t border-kumo-hairline px-4 py-2.5"
                            >
                                <Link
                                    href={`/dashboard/services/${service.id}`}
                                    className="min-w-0 flex-1 truncate text-[13px] text-kumo-default no-underline hover:text-kumo-strong"
                                >
                                    {service.name}
                                </Link>
                                <span className="text-[11.5px] text-kumo-subtle">{service.projectName}</span>
                                <span className="text-[11.5px] text-kumo-subtle">
                                    {serviceStatusLabel(service.status)}
                                </span>
                                <span className="text-[11.5px] text-kumo-subtle tabular-nums">
                                    CPU {service.cpuUsage ?? 'belum ada'}/{service.cpuLimit} · RAM{' '}
                                    {service.memoryUsageMb ?? 'belum ada'}/{service.memoryLimitMb} MB
                                </span>
                            </div>
                        ))}
                        {usage.services.length === 0 && (
                            <p className="px-4 py-6 text-[12.5px] text-kumo-subtle">Belum ada Service.</p>
                        )}
                    </div>
                </section>

                <section className="mt-4 overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    <h2 className="px-4 pt-4 text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                        Database
                    </h2>
                    <div className="mt-2">
                        {usage.databases.map((database) => (
                            <div
                                key={database.id}
                                className="flex flex-wrap items-center gap-3 border-t border-kumo-hairline px-4 py-2.5"
                            >
                                <span className="min-w-0 flex-1 truncate text-[13px] text-kumo-default">
                                    {database.projectName}
                                </span>
                                <span className="text-[11.5px] text-kumo-subtle">
                                    {database.engine} {database.version}
                                </span>
                                <span className="text-[11.5px] text-kumo-subtle">{statusLabel(database.status)}</span>
                                <span className="text-[11.5px] text-kumo-subtle tabular-nums">
                                    {database.usageMb ?? 'belum ada'}/{database.storageLimitMb} MB
                                </span>
                            </div>
                        ))}
                        {usage.databases.length === 0 && (
                            <p className="px-4 py-6 text-[12.5px] text-kumo-subtle">Belum ada Database.</p>
                        )}
                    </div>
                </section>
            </ConsoleShell>
        </>
    );
}

function Card({ label, value, used, limit }: { label: string; value: string; used?: number; limit?: number }) {
    return (
        <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-4">
            <p className="text-[11.5px] tracking-wide text-kumo-subtle uppercase">{label}</p>
            <p className="mt-1 text-[20px] font-semibold tabular-nums">{value}</p>
            {used !== undefined && limit !== undefined && <Meter used={used} limit={limit} />}
        </div>
    );
}

function Limit({ label, value }: { label: string; value: string | number }) {
    return (
        <div>
            <dt className="text-kumo-subtle">{label}</dt>
            <dd className="text-kumo-default tabular-nums">{value}</dd>
        </div>
    );
}
