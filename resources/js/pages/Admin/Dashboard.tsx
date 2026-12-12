import { Head, Link, usePoll } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row, Table, Td, Th } from '../../components/admin-ui';
import { Stat, statusLabel } from '../../components/ui';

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
    const unhealthyNodes = nodes.filter((node) => node.status !== 'healthy').length;
    const failedDeployments = recent_deployments.filter((deployment) => deployment.status === 'failed').length;

    usePoll(20000, { only: ['counts', 'recent_deployments', 'jobs', 'nodes'] });
    const platformTotals: Array<[string, number]> = [
        ['User', counts.users ?? 0],
        ['Organization', counts.organizations ?? 0],
        ['Project', counts.projects ?? 0],
        ['Service', counts.services ?? 0],
        ['Database', counts.databases ?? 0],
        ['Bucket', counts.buckets ?? 0],
        ['Deployment', counts.deployments ?? 0],
        ['Backup', counts.backups ?? 0],
    ];

    return (
        <>
            <Head title="Admin" />

            <AdminShell user={user} title="Platform admin" description="A summary of the whole platform.">
                <section className="grid gap-3 sm:grid-cols-3">
                    <Stat
                        label="Failed Jobs"
                        value={
                            <span className="text-[28px] tabular-nums">
                                {(jobs.failed ?? 0).toLocaleString('id-ID')}
                            </span>
                        }
                        hint="Worker Jobs that need review."
                    />
                    <Stat
                        label="Node unhealthy"
                        value={
                            <span className="text-[28px] tabular-nums">{unhealthyNodes.toLocaleString('id-ID')}</span>
                        }
                        hint="Nodes that do not report a healthy status."
                    />
                    <Stat
                        label="Failed Deployments"
                        value={
                            <span className="text-[28px] tabular-nums">
                                {failedDeployments.toLocaleString('id-ID')}
                            </span>
                        }
                        hint="The most recent failed Deployment."
                    />
                </section>

                <details className="mt-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    <summary className="cursor-pointer px-4 py-3 text-[13px] font-semibold text-kumo-default">
                        Platform overview
                    </summary>
                    <Table>
                        <thead>
                            <tr>
                                <Th>Metric</Th>
                                <Th>Count</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {platformTotals.map(([label, value]) => (
                                <tr key={label}>
                                    <Td>{label}</Td>
                                    <Td className="tabular-nums">{value.toLocaleString('id-ID')}</Td>
                                </tr>
                            ))}
                        </tbody>
                    </Table>
                </details>

                <div className="mt-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                    <Card title="Job queue" description="Status of every worker Job.">
                        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                            {['queued', 'running', 'succeeded', 'failed'].map((status) => (
                                <div
                                    key={status}
                                    className="rounded-lg bg-kumo-elevated px-3 py-2.5 ring ring-kumo-hairline"
                                >
                                    <p className="text-[10.5px] tracking-wide text-kumo-subtle uppercase">
                                        {statusLabel(status)}
                                    </p>
                                    <p className="mt-0.5 text-[18px] font-semibold tabular-nums">
                                        {(jobs[status] ?? 0).toLocaleString('id-ID')}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </Card>

                    <Card
                        title="Node"
                        description="The Agent that runs the containers."
                        actions={
                            <Link
                                href="/admin/infrastructure"
                                className="text-[11.5px] text-kumo-subtle hover:text-kumo-strong"
                            >
                                Detail →
                            </Link>
                        }
                    >
                        {nodes.length === 0 ? (
                            <Empty hint="Start the Node Agent so the Node list fills in.">No Nodes yet.</Empty>
                        ) : (
                            nodes.map((node) => (
                                <Row key={node.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">{node.name}</p>
                                        <p className="text-[11.5px] text-kumo-subtle">
                                            Last seen {formatTime(node.lastSeenAt)}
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
                            <Link href="/admin/runs" className="text-[11.5px] text-kumo-subtle hover:text-kumo-strong">
                                All runs →
                            </Link>
                        }
                    >
                        {recent_deployments.length === 0 ? (
                            <Empty hint="Deploy the Service once so the Deployment history shows up here.">
                                No Deployments yet.
                            </Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Service</Th>
                                        <Th>Status</Th>
                                        <Th>Created</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {recent_deployments.map((deployment) => (
                                        <tr key={deployment.id}>
                                            <Td>{deployment.serviceName}</Td>
                                            <Td>
                                                <StatusBadge status={deployment.status} />
                                            </Td>
                                            <Td className="text-kumo-subtle">{formatTime(deployment.createdAt)}</Td>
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
