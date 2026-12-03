import { Head, Link } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row, Stat, Table, Td, Th } from '../../components/admin-ui';

interface RecentDeployment {
    id: string;
    serviceName: string;
    status: string;
    createdAt: string;
}

interface NodeSummary {
    id: string;
    name: string;
    status: string;
    lastSeenAt: string | null;
}

export default function AdminDashboard({
    user,
    counts,
    recent_deployments,
    jobs,
    nodes,
}: {
    user: AdminUser;
    counts: Record<string, number>;
    recent_deployments: RecentDeployment[];
    jobs: Record<string, number>;
    nodes: NodeSummary[];
}) {
    return (
        <>
            <Head title="Admin" />

            <AdminShell user={user} title="Platform admin" description="Ringkasan seluruh platform.">
                <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    <Stat label="User" value={counts.users ?? 0} />
                    <Stat label="Organization" value={counts.organizations ?? 0} />
                    <Stat label="Project" value={counts.projects ?? 0} />
                    <Stat label="Service" value={counts.services ?? 0} />
                    <Stat label="Database" value={counts.databases ?? 0} />
                    <Stat label="Bucket" value={counts.buckets ?? 0} />
                    <Stat label="Deployment" value={counts.deployments ?? 0} />
                    <Stat label="Backup" value={counts.backups ?? 0} />
                </section>

                <div className="mt-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                    <Card title="Job queue" description="Status seluruh Job worker.">
                        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                            {['queued', 'running', 'succeeded', 'failed'].map((status) => (
                                <div key={status} className="rounded-lg border border-white/10 px-3 py-2.5">
                                    <p className="text-[10.5px] tracking-wide text-zinc-500 uppercase">{status}</p>
                                    <p className="mt-0.5 text-[18px] font-semibold tabular-nums">
                                        {(jobs[status] ?? 0).toLocaleString('id-ID')}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </Card>

                    <Card
                        title="Node"
                        description="Agent yang menjalankan container."
                        actions={
                            <Link href="/admin/infrastructure" className="text-[11.5px] text-zinc-400 hover:text-white">
                                Detail →
                            </Link>
                        }
                    >
                        {nodes.length === 0 ? (
                            <Empty>Belum ada Node.</Empty>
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

                <div className="mt-4">
                    <Card
                        title="Deployment terbaru"
                        actions={
                            <Link href="/admin/runs" className="text-[11.5px] text-zinc-400 hover:text-white">
                                Semua run →
                            </Link>
                        }
                    >
                        {recent_deployments.length === 0 ? (
                            <Empty>Belum ada Deployment.</Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Service</Th>
                                        <Th>Status</Th>
                                        <Th>Dibuat</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {recent_deployments.map((deployment) => (
                                        <tr key={deployment.id}>
                                            <Td>{deployment.serviceName}</Td>
                                            <Td>
                                                <StatusBadge status={deployment.status} />
                                            </Td>
                                            <Td className="text-zinc-500">{formatTime(deployment.createdAt)}</Td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Table>
                        )}
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
