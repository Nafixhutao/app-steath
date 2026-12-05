import { Head } from '@inertiajs/react';

import AdminShell, { type AdminUser } from '../../components/admin-shell';
import { JobTable, type JobRow } from '../../components/admin-jobs';
import { Pagination, type Paginator } from '../../components/pagination';
import { Card } from '../../components/admin-ui';

export default function AdminRuns({ user, jobs }: { user: AdminUser; jobs: Paginator<JobRow> }) {
    return (
        <>
            <Head title="Admin · Runs" />

            <AdminShell user={user} title="Runs" description={`${jobs.total} Job, terbaru lebih dulu.`}>
                <Card>
                    <JobTable jobs={jobs.data} />
                    {jobs.data.length > 0 && <Pagination paginator={jobs} />}
                </Card>
            </AdminShell>
        </>
    );
}
