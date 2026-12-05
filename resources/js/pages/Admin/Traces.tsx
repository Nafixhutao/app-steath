import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Pagination, type Paginator } from '../../components/pagination';
import { Card, Empty } from '../../components/admin-ui';

interface TraceRow {
    deploymentId: string;
    sequence: number;
    serviceName: string;
    message: string;
    createdAt: string;
}

export default function AdminTraces({ user, traces }: { user: AdminUser; traces: Paginator<TraceRow> }) {
    return (
        <>
            <Head title="Admin · Traces" />

            <AdminShell user={user} title="Traces" description={`${traces.total} baris build log.`}>
                <Card>
                    {traces.data.length === 0 ? (
                        <Empty>Belum ada build log.</Empty>
                    ) : (
                        <>
                            <div className="divide-y divide-kumo-hairline font-mono text-[11.5px]">
                                {traces.data.map((trace) => (
                                    <div
                                        key={`${trace.deploymentId}-${trace.sequence}`}
                                        className="flex gap-3 px-4 py-1.5"
                                    >
                                        <span className="shrink-0 text-kumo-inactive">
                                            {formatTime(trace.createdAt)}
                                        </span>
                                        <span className="shrink-0 text-kumo-link">{trace.serviceName}</span>
                                        <span className="min-w-0 flex-1 whitespace-pre-wrap text-kumo-subtle">
                                            {trace.message}
                                        </span>
                                    </div>
                                ))}
                            </div>
                            <Pagination paginator={traces} />
                        </>
                    )}
                </Card>
            </AdminShell>
        </>
    );
}
