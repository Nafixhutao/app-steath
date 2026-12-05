import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Stat, Table, Td, Th } from '../../components/admin-ui';

interface OrganizationUsage {
    id: string;
    name: string;
    projects: number;
    services: number;
    databases: number;
    buckets: number;
    createdAt: string;
}

export default function AdminUsage({
    user,
    totals,
    organizations,
}: {
    user: AdminUser;
    totals: Record<string, number>;
    organizations: OrganizationUsage[];
}) {
    return (
        <>
            <Head title="Admin · Usage" />

            <AdminShell user={user} title="Usage" description="Pemakaian resource seluruh Organization.">
                <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    <Stat label="Organization" value={totals.organizations ?? 0} />
                    <Stat label="Project" value={totals.projects ?? 0} />
                    <Stat label="Service" value={totals.services ?? 0} />
                    <Stat label="Database" value={totals.databases ?? 0} />
                    <Stat label="Bucket" value={totals.buckets ?? 0} />
                    <Stat label="Volume" value={totals.volumes ?? 0} />
                    <Stat label="Domain" value={totals.domains ?? 0} />
                    <Stat label="Deployment" value={totals.deployments ?? 0} />
                </section>

                <div className="mt-6">
                    <Card title="Per Organization" description="Diurutkan dari Service terbanyak.">
                        {organizations.length === 0 ? (
                            <Empty>Belum ada Organization.</Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Organization</Th>
                                        <Th>Project</Th>
                                        <Th>Service</Th>
                                        <Th>Database</Th>
                                        <Th>Bucket</Th>
                                        <Th>Dibuat</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {organizations.map((row) => (
                                        <tr key={row.id}>
                                            <Td className="text-kumo-strong">{row.name}</Td>
                                            <Td className="tabular-nums">{row.projects}</Td>
                                            <Td className="tabular-nums">{row.services}</Td>
                                            <Td className="tabular-nums">{row.databases}</Td>
                                            <Td className="tabular-nums">{row.buckets}</Td>
                                            <Td className="text-kumo-subtle">{formatTime(row.createdAt)}</Td>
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
