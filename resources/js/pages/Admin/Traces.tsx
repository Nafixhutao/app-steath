import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Card, Empty } from '../../components/admin-ui';

interface TraceRow {
    serviceName: string;
    deploymentId: string;
    sequence: number;
    message: string;
    createdAt: string;
}

export default function AdminTraces({ user, traces }: { user: AdminUser; traces: TraceRow[] }) {
    return (
        <>
            <Head title="Admin · Traces" />

            <AdminShell user={user} title="Traces" description="200 baris build log terakhir.">
                <Card>
                    {traces.length === 0 ? (
                        <Empty>Belum ada build log.</Empty>
                    ) : (
                        <div className="divide-y divide-white/5 font-mono text-[11.5px]">
                            {traces.map((trace) => (
                                <div key={`${trace.deploymentId}-${trace.sequence}`} className="flex gap-3 px-4 py-1.5">
                                    <span className="shrink-0 text-zinc-600">{formatTime(trace.createdAt)}</span>
                                    <span className="shrink-0 text-[#f9a45c]">{trace.serviceName}</span>
                                    <span className="min-w-0 flex-1 whitespace-pre-wrap text-zinc-400">
                                        {trace.message}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </Card>
            </AdminShell>
        </>
    );
}
