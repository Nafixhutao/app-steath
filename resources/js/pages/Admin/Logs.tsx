import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row } from '../../components/admin-ui';

interface AuditRow {
    id: number;
    action: string;
    organizationName: string | null;
    actorEmail: string | null;
    details: string;
    createdAt: string;
}

export default function AdminLogs({ user, events }: { user: AdminUser; events: AuditRow[] }) {
    return (
        <>
            <Head title="Admin · Logs" />

            <AdminShell user={user} title="Logs" description="200 Audit Event terakhir.">
                <Card>
                    {events.length === 0 ? (
                        <Empty>Belum ada Audit Event.</Empty>
                    ) : (
                        events.map((event) => (
                            <Row key={event.id}>
                                <div className="min-w-0 flex-1">
                                    <p className="truncate font-mono text-[12px] text-zinc-200">{event.action}</p>
                                    <p className="text-[11.5px] text-zinc-500">
                                        {event.organizationName ?? 'platform'} · {event.actorEmail ?? 'sistem'} ·{' '}
                                        {formatTime(event.createdAt)}
                                    </p>
                                    <details className="mt-1">
                                        <summary className="cursor-pointer text-[11px] text-zinc-600 hover:text-zinc-400">
                                            Detail
                                        </summary>
                                        <pre className="mt-1 max-h-40 overflow-auto rounded bg-black/40 p-2 text-[11px] whitespace-pre-wrap text-zinc-400">
                                            {event.details}
                                        </pre>
                                    </details>
                                </div>
                            </Row>
                        ))
                    )}
                </Card>
            </AdminShell>
        </>
    );
}
