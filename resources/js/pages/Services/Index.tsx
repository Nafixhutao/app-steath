import { LinkButton } from '@cloudflare/kumo';
import { Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { Dot, Empty, statusLabel } from '../../components/ui';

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

function serviceStatusLabel(status: string): string {
    return status === 'not_deployed' ? 'Belum di-deploy' : statusLabel(status);
}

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
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                        <Empty
                            title="Belum ada Service"
                            hint="Service dibuat dari halaman Project. Setiap Service dibangun dari repository Git."
                            action={
                                <LinkButton variant="primary" href="/dashboard/projects">
                                    Buka Project
                                </LinkButton>
                            }
                        />
                    </div>
                ) : (
                    <div className="overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                        {services.map((service) => (
                            <Link
                                key={service.id}
                                href={`/dashboard/services/${service.id}`}
                                className="flex items-center gap-4 border-b border-kumo-hairline px-5 py-3 no-underline transition last:border-b-0 hover:bg-kumo-tint"
                            >
                                <Dot status={service.status} />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-medium text-kumo-strong">
                                        {service.name}{' '}
                                        <span className="font-normal text-kumo-subtle">· {service.projectName}</span>
                                    </p>
                                    <p className="truncate font-mono text-[11.5px] text-kumo-subtle">
                                        {service.repoUrl.replace(/^https:\/\//, '')} @ {service.branch}
                                    </p>
                                </div>
                                <span className="hidden text-[12px] text-kumo-subtle sm:block">
                                    {serviceStatusLabel(service.status)}
                                </span>
                                <span className="hidden max-w-[220px] truncate font-mono text-[11.5px] text-kumo-subtle md:block">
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
