import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row } from '../../components/admin-ui';

interface InfrastructureNode {
    id: string;
    name: string;
    status: string;
    baseUrl: string;
    lastSeenAt: string | null;
    capacity: Record<string, unknown>;
    cpuPercent: number | null;
    memoryUsedMb: number | null;
    memoryTotalMb: number | null;
    storageUsedMb: number | null;
    storageTotalMb: number | null;
    capturedAt: string | null;
}

function percent(used: number | null, total: number | null): number {
    if (!used || !total) {
        return 0;
    }

    return Math.min(100, Math.round((used / total) * 100));
}

function Meter({ label, value, detail }: { label: string; value: number; detail: string }) {
    return (
        <div>
            <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-kumo-subtle">{label}</span>
                <span className="text-kumo-subtle tabular-nums">{detail}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-kumo-tint">
                <div
                    className={`h-full ${value >= 90 ? 'bg-kumo-danger' : value >= 70 ? 'bg-kumo-warning' : 'bg-kumo-success'}`}
                    style={{ width: `${value}%` }}
                />
            </div>
        </div>
    );
}

export default function AdminInfrastructure({ user, nodes }: { user: AdminUser; nodes: InfrastructureNode[] }) {
    return (
        <>
            <Head title="Admin · Infrastructure" />

            <AdminShell user={user} title="Infrastructure" description="Node Agent dan metrik host terakhir.">
                {nodes.length === 0 ? (
                    <Card>
                        <Empty>Belum ada Node terdaftar.</Empty>
                    </Card>
                ) : (
                    <div className="grid gap-4 lg:grid-cols-2">
                        {nodes.map((node) => (
                            <Card key={node.id} title={node.name} description={node.baseUrl}>
                                <Row>
                                    <div className="flex w-full items-center justify-between">
                                        <div>
                                            <p className="text-[11.5px] text-kumo-subtle">
                                                Terakhir terlihat {formatTime(node.lastSeenAt)}
                                            </p>
                                            <p className="text-[11.5px] text-kumo-subtle">
                                                Sampel {formatTime(node.capturedAt)}
                                            </p>
                                        </div>
                                        <StatusBadge status={node.status} />
                                    </div>
                                </Row>
                                <div className="space-y-3 px-4 py-4">
                                    <Meter
                                        label="CPU"
                                        value={Math.round(node.cpuPercent ?? 0)}
                                        detail={`${Math.round(node.cpuPercent ?? 0)}%`}
                                    />
                                    <Meter
                                        label="Memory"
                                        value={percent(node.memoryUsedMb, node.memoryTotalMb)}
                                        detail={`${node.memoryUsedMb ?? 0} / ${node.memoryTotalMb ?? 0} MB`}
                                    />
                                    <Meter
                                        label="Storage"
                                        value={percent(node.storageUsedMb, node.storageTotalMb)}
                                        detail={`${node.storageUsedMb ?? 0} / ${node.storageTotalMb ?? 0} MB`}
                                    />
                                </div>
                            </Card>
                        ))}
                    </div>
                )}
            </AdminShell>
        </>
    );
}
