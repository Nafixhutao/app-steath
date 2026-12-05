import { LinkButton } from '@cloudflare/kumo';
import { Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface DatabaseSummary {
    id: string;
    projectId: string;
    projectName: string;
    engine: string;
    version: string;
    databaseName: string;
    username: string;
    storageLimitMb: number;
    status: string;
    healthy: boolean;
    usageMb: number | null;
    overQuota: boolean;
    connectionString: string | null;
    createdAt: string;
    updatedAt: string;
}

const statusLabel: Record<string, string> = {
    running: 'Berjalan',
    provisioning: 'Menyiapkan',
    stopped: 'Berhenti',
    failed: 'Gagal',
};

const statusDot: Record<string, string> = {
    running: 'bg-kumo-success',
    provisioning: 'bg-kumo-warning',
    stopped: 'bg-kumo-interact',
    failed: 'bg-kumo-danger',
};

export default function DatabasesIndex({
    user,
    organization,
    member,
    databases,
    can_manage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    databases: DatabaseSummary[];
    can_manage: boolean;
}) {
    return (
        <>
            <Head title="Database" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Database"
                description={`${databases.length} Database di ${organization.name}`}
            >
                {databases.length === 0 ? (
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line px-6 py-14 text-center">
                        <h2 className="text-[15px] font-medium">Belum ada Database</h2>
                        <p className="mx-auto mt-1 max-w-md text-[12.5px] text-kumo-subtle">
                            Database dibuat dari tab Database di sebuah Project.{' '}
                            {can_manage
                                ? 'Buka Project untuk membuat yang pertama.'
                                : 'Hubungi owner atau admin Organization.'}
                        </p>
                        <LinkButton variant="primary" href="/dashboard/projects">
                            Buka Project
                        </LinkButton>
                    </div>
                ) : (
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[560px] text-left">
                                <thead>
                                    <tr className="border-b border-kumo-fill bg-kumo-base text-[11.5px] text-kumo-default">
                                        <th scope="col" className="px-5 py-2.5 font-semibold">
                                            Database
                                        </th>
                                        <th scope="col" className="px-5 py-2.5 font-semibold">
                                            Engine
                                        </th>
                                        <th scope="col" className="px-5 py-2.5 font-semibold">
                                            Status
                                        </th>
                                        <th scope="col" className="px-5 py-2.5 font-semibold">
                                            Penyimpanan
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {databases.map((database) => (
                                        <tr
                                            key={database.id}
                                            className="relative border-b border-kumo-hairline last:border-b-0 hover:bg-kumo-tint"
                                        >
                                            <td className="px-5 py-3">
                                                <div className="min-w-0">
                                                    <Link
                                                        href={`/dashboard/projects/${database.projectId}`}
                                                        className="block truncate text-[13px] font-medium text-kumo-strong no-underline after:absolute after:inset-0 after:content-['']"
                                                    >
                                                        {database.databaseName}
                                                    </Link>
                                                    <p className="truncate text-[11.5px] text-kumo-subtle">
                                                        {database.projectName}
                                                    </p>
                                                </div>
                                            </td>
                                            <td className="px-5 py-3 text-[12px] whitespace-nowrap text-kumo-subtle">
                                                {database.engine === 'mysql' ? 'MySQL' : 'PostgreSQL'}{' '}
                                                {database.version}
                                            </td>
                                            <td className="px-5 py-3">
                                                <span className="flex items-center gap-2 text-[12px] text-kumo-subtle">
                                                    <span
                                                        className={`size-1.5 rounded-full ${statusDot[database.status] ?? 'bg-kumo-interact'}`}
                                                    />
                                                    {statusLabel[database.status] ?? database.status}
                                                </span>
                                            </td>
                                            <td className="px-5 py-3 text-[12px] whitespace-nowrap text-kumo-subtle tabular-nums">
                                                {database.usageMb === null
                                                    ? `${database.storageLimitMb} MB`
                                                    : `${database.usageMb} / ${database.storageLimitMb} MB`}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </ConsoleShell>
        </>
    );
}
