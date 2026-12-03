import { Head } from '@inertiajs/react';

import AdminShell, { type AdminUser } from '../../components/admin-shell';
import { JobTable, type JobRow } from '../../components/admin-jobs';
import { Card } from '../../components/admin-ui';

export default function AdminRuns({ user, jobs }: { user: AdminUser; jobs: JobRow[] }) {
    return (
        <>
            <Head title="Admin · Runs" />

            <AdminShell user={user} title="Runs" description="100 Job terakhir, terbaru lebih dulu.">
                <Card>
                    <JobTable jobs={jobs} />
                </Card>
            </AdminShell>
        </>
    );
}
