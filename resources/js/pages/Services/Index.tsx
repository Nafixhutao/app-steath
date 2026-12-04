import { Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface ServiceSummary {
    id: string;
    projectId: string;
    projectName: string;
    name: string;
    slug: string;
    repoUrl: string;
    branch: string;
    status: string;
    platformHostname: string;
    url: string;
    containerPort: number;
    cpuLimit: number;
    memoryLimitMb: number;
    autoDeploy: boolean;
    needsRedeploy: boolean;
}

const statusLabel: Record<string, string> = {
    not_deployed: 'Belum di-deploy',
    deploying: 'Deploying',
    running: 'Berjalan',
    stopped: 'Berhenti',
    failed: 'Gagal',
    suspended: 'Ditangguhkan',
};

const statusDot: Record<string, string> = {
    running: 'bg-emerald-400',
    deploying: 'bg-amber-400',
    failed: 'bg-red-400',
    suspended: 'bg-orange-400',
    stopped: 'bg-zinc-500',
    not_deployed: 'bg-zinc-600',
};

export default function ServicesIndex({
    user,
    organization,
    member,
    services,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    services: ServiceSummary[];
    can_manage: boolean;
}) {
    return (
        <>
            <Head title="Service" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Service"
                description={`${services.length} Service di ${organization.name}`}
            >
                {services.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-6 py-14 text-center">
                        <h2 className="text-[15px] font-medium">Belum ada Service</h2>
                        <p className="mx-auto mt-1 max-w-md text-[12.5px] text-zinc-500">
                            Service dibuat dari halaman Project. Setiap Service dibangun dari repository Git.
                        </p>
                        <Link
                            href="/dashboard/projects"
                            className="mt-4 inline-flex rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] no-underline"
                        >
                            Buka Project
                        </Link>
                    </div>
                ) : (
                    <div className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                        {services.map((service) => (
                            <Link
                                key={service.id}
                                href={`/dashboard/services/${service.id}`}
                                className="flex items-center gap-4 border-b border-white/5 px-5 py-3 no-underline transition last:border-b-0 hover:bg-white/[0.03]"
                            >
                                <span
                                    className={`size-2 shrink-0 rounded-full ${statusDot[service.status] ?? 'bg-zinc-600'}`}
                                />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-medium text-zinc-100">
                                        {service.name}{' '}
                                        <span className="font-normal text-zinc-500">· {service.projectName}</span>
                                    </p>
                                    <p className="truncate font-mono text-[11.5px] text-zinc-500">
                                        {service.repoUrl.replace(/^https:\/\//, '')} @ {service.branch}
                                    </p>
                                </div>
                                <span className="hidden text-[12px] text-zinc-500 sm:block">
                                    {statusLabel[service.status] ?? service.status}
                                </span>
                                <span className="hidden max-w-[220px] truncate font-mono text-[11.5px] text-zinc-500 md:block">
                                    {service.platformHostname}
                                </span>
                            </Link>
                        ))}
                    </div>
                )}
            </ConsoleShell>
        </>
    );
}
