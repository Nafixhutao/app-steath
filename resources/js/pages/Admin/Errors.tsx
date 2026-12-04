import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { JobTable, type JobRow } from '../../components/admin-jobs';
import { Card, Empty, Row } from '../../components/admin-ui';

interface FailedDeployment {
    id: string;
    serviceName: string;
    errorMessage: string | null;
    createdAt: string;
}

interface FailedBackup {
    id: string;
    targetType: string;
    errorMessage: string | null;
    createdAt: string;
}

export default function AdminErrors({
    user,
    jobs,
    deployments,
    backups,
}: {
    user: AdminUser;
    jobs: JobRow[];
    deployments: FailedDeployment[];
    backups: FailedBackup[];
}) {
    return (
        <>
            <Head title="Admin · Errors" />

            <AdminShell user={user} title="Errors" description="Job, Deployment, dan Backup yang gagal.">
                <div className="grid gap-4">
                    <Card title="Failed jobs">
                        <JobTable jobs={jobs} />
                    </Card>

                    <Card title="Failed deployments">
                        {deployments.length === 0 ? (
                            <Empty>Belum ada Deployment yang gagal.</Empty>
                        ) : (
                            deployments.map((deployment) => (
                                <Row key={deployment.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-zinc-100">{deployment.serviceName}</p>
                                        <p className="truncate text-[11.5px] text-red-400">
                                            {deployment.errorMessage ?? 'tanpa pesan'}
                                        </p>
                                    </div>
                                    <span className="text-[11.5px] text-zinc-500">
                                        {formatTime(deployment.createdAt)}
                                    </span>
                                </Row>
                            ))
                        )}
                    </Card>

                    <Card title="Failed backups">
                        {backups.length === 0 ? (
                            <Empty>Belum ada Backup yang gagal.</Empty>
                        ) : (
                            backups.map((backup) => (
                                <Row key={backup.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-zinc-100 capitalize">
                                            {backup.targetType}
                                        </p>
                                        <p className="truncate text-[11.5px] text-red-400">
                                            {backup.errorMessage ?? 'tanpa pesan'}
                                        </p>
                                    </div>
                                    <span className="text-[11.5px] text-zinc-500">{formatTime(backup.createdAt)}</span>
                                </Row>
                            ))
                        )}
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
