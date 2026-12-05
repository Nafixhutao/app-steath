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
                    <Card title="Job gagal">
                        <JobTable jobs={jobs} />
                    </Card>

                    <Card title="Deployment gagal">
                        {deployments.length === 0 ? (
                            <Empty>Belum ada Deployment yang gagal.</Empty>
                        ) : (
                            deployments.map((deployment) => (
                                <Row key={deployment.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">
                                            {deployment.serviceName}
                                        </p>
                                        <p className="truncate text-[11.5px] text-kumo-danger">
                                            {deployment.errorMessage ?? 'tanpa pesan'}
                                        </p>
                                    </div>
                                    <span className="text-[11.5px] text-kumo-subtle">
                                        {formatTime(deployment.createdAt)}
                                    </span>
                                </Row>
                            ))
                        )}
                    </Card>

                    <Card title="Backup gagal">
                        {backups.length === 0 ? (
                            <Empty>Belum ada Backup yang gagal.</Empty>
                        ) : (
                            backups.map((backup) => (
                                <Row key={backup.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong capitalize">
                                            {backup.targetType}
                                        </p>
                                        <p className="truncate text-[11.5px] text-kumo-danger">
                                            {backup.errorMessage ?? 'tanpa pesan'}
                                        </p>
                                    </div>
                                    <span className="text-[11.5px] text-kumo-subtle">
                                        {formatTime(backup.createdAt)}
                                    </span>
                                </Row>
                            ))
                        )}
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
