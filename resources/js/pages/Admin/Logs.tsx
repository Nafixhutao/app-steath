import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Pagination, type Paginator } from '../../components/pagination';
import { Card, Empty, Row } from '../../components/admin-ui';

interface AuditRow {
    id: number;
    action: string;
    organizationName: string | null;
    actorEmail: string | null;
    details: string;
    createdAt: string;
}

export default function AdminLogs({ user, events }: { user: AdminUser; events: Paginator<AuditRow> }) {
    return (
        <>
            <Head title="Admin · Logs" />

            <AdminShell user={user} title="Logs" description={`${events.total} Audit Event.`}>
                <Card>
                    {events.data.length === 0 ? (
                        <Empty>Belum ada Audit Event.</Empty>
                    ) : (
                        <>
                            {events.data.map((event) => (
                                <Row key={event.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate font-mono text-[12px] text-kumo-default">
                                            {event.action}
                                        </p>
                                        <p className="text-[11.5px] text-kumo-subtle">
                                            {event.organizationName ?? 'platform'} · {event.actorEmail ?? 'sistem'} ·{' '}
                                            {formatTime(event.createdAt)}
                                        </p>
                                        <details className="mt-1">
                                            <summary className="cursor-pointer text-[11px] text-kumo-subtle hover:text-kumo-subtle">
                                                Detail
                                            </summary>
                                            <pre className="mt-1 max-h-40 overflow-auto rounded bg-kumo-elevated p-2 text-[11px] whitespace-pre-wrap text-kumo-subtle">
                                                {event.details}
                                            </pre>
                                        </details>
                                    </div>
                                </Row>
                            ))}
                            <Pagination paginator={events} />
                        </>
                    )}
                </Card>
            </AdminShell>
        </>
    );
}
