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
    running: 'bg-emerald-400',
    provisioning: 'bg-amber-400',
    stopped: 'bg-zinc-500',
    failed: 'bg-red-400',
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
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-6 py-14 text-center">
                        <h2 className="text-[15px] font-medium">Belum ada Database</h2>
                        <p className="mx-auto mt-1 max-w-md text-[12.5px] text-zinc-500">
                            Database dibuat dari tab Database di sebuah Project.{' '}
                            {can_manage
                                ? 'Buka Project untuk membuat yang pertama.'
                                : 'Hubungi owner atau admin Organization.'}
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
                        <div className="grid grid-cols-[1fr_140px_130px_170px] gap-3 border-b border-white/10 px-5 py-2.5 text-[11.5px] text-zinc-500">
                            <span>Database</span>
                            <span>Engine</span>
                            <span>Status</span>
                            <span>Penyimpanan</span>
                        </div>
                        {databases.map((database) => (
                            <Link
                                key={database.id}
                                href={`/dashboard/projects/${database.projectId}`}
                                className="grid grid-cols-[1fr_140px_130px_170px] items-center gap-3 border-b border-white/5 px-5 py-3 no-underline transition last:border-b-0 hover:bg-white/[0.03]"
                            >
                                <div className="min-w-0">
                                    <p className="truncate text-[13px] font-medium text-zinc-100">
                                        {database.databaseName}
                                    </p>
                                    <p className="truncate text-[11.5px] text-zinc-500">{database.projectName}</p>
                                </div>
                                <span className="text-[12px] text-zinc-400">
                                    {database.engine === 'mysql' ? 'MySQL' : 'PostgreSQL'} {database.version}
                                </span>
                                <span className="flex items-center gap-2 text-[12px] text-zinc-400">
                                    <span
                                        className={`size-1.5 rounded-full ${statusDot[database.status] ?? 'bg-zinc-600'}`}
                                    />
                                    {statusLabel[database.status] ?? database.status}
                                </span>
                                <span className="text-[12px] text-zinc-500 tabular-nums">
                                    {database.usageMb === null
                                        ? `${database.storageLimitMb} MB`
                                        : `${database.usageMb} / ${database.storageLimitMb} MB`}
                                </span>
                            </Link>
                        ))}
                    </div>
                )}
            </ConsoleShell>
        </>
    );
}
