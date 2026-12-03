import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Row, Stat } from '../../components/admin-ui';

interface NodeSummary {
    id: string;
    name: string;
    status: string;
    lastSeenAt: string | null;
}

export default function AdminStatus({
    user,
    database,
    migrations,
    nodes,
    open_incidents,
}: {
    user: AdminUser;
    database: string;
    migrations: string;
    nodes: NodeSummary[];
    open_incidents: number;
}) {
    return (
        <>
            <Head title="Admin · Status" />

            <AdminShell user={user} title="Status" description="Kesehatan platform dan Node Agent.">
                <section className="grid gap-3 sm:grid-cols-3">
                    <Stat label="Database" value={database} />
                    <Stat label="Migrations" value={migrations} />
                    <Stat label="Insiden terbuka" value={open_incidents} />
                </section>

                <div className="mt-6">
                    <Card title="Node">
                        {nodes.length === 0 ? (
                            <p className="px-4 py-6 text-center text-[12.5px] text-zinc-500">Belum ada Node.</p>
                        ) : (
                            nodes.map((node) => (
                                <Row key={node.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-zinc-100">{node.name}</p>
                                        <p className="text-[11.5px] text-zinc-500">
                                            Terakhir terlihat {formatTime(node.lastSeenAt)}
                                        </p>
                                    </div>
                                    <StatusBadge status={node.status} />
                                </Row>
                            ))
                        )}
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
