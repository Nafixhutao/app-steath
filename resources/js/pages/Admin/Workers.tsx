import { Banner } from '@cloudflare/kumo';
import { Head, usePoll } from '@inertiajs/react';

import AdminShell, { type AdminUser } from '../../components/admin-shell';
import { JobTable, type JobRow } from '../../components/admin-jobs';
import { Card, Stat } from '../../components/admin-ui';

export default function AdminWorkers({
    user,
    counts,
    jobs,
    stale,
}: {
    user: AdminUser;
    counts: Record<string, number>;
    jobs: JobRow[];
    stale: number;
}) {
    usePoll(10000, { only: ['counts', 'jobs', 'stale'] });

    return (
        <>
            <Head title="Admin · Workers" />

            <AdminShell user={user} title="Workers" description="Antrean Job yang dijalankan proses worker.">
                {stale > 0 && (
                    <Banner
                        className="mb-4"
                        variant="error"
                        description={`${stale} Job berstatus running lebih dari 15 menit. Worker mungkin berhenti di tengah Job.`}
                    />
                )}

                <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <Stat label="Queued" value={counts.queued ?? 0} />
                    <Stat label="Running" value={counts.running ?? 0} />
                    <Stat label="Succeeded" value={counts.succeeded ?? 0} />
                    <Stat label="Failed" value={counts.failed ?? 0} />
                    <Stat label="Cancelled" value={counts.cancelled ?? 0} />
                </section>

                <div className="mt-6">
                    <Card title="Job terbaru">
                        <JobTable jobs={jobs} />
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
