import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Pagination, type Paginator } from '../../components/pagination';
import { Card, Empty, Table, Td, Th } from '../../components/admin-ui';

interface AdminUserRow {
    id: string;
    name: string;
    email: string;
    platformAdmin: boolean;
    organizationCount: number;
    createdAt: string;
}

export default function AdminUsers({ user, users }: { user: AdminUser; users: Paginator<AdminUserRow> }) {
    return (
        <>
            <Head title="Admin · Users" />

            <AdminShell user={user} title="Users" description={`${users.total} akun terdaftar.`}>
                <Card>
                    {users.data.length === 0 ? (
                        <Empty hint="Pengguna baru akan muncul di sini setelah mereka mendaftar.">
                            Belum ada User.
                        </Empty>
                    ) : (
                        <>
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Nama</Th>
                                        <Th>Email</Th>
                                        <Th>Organization</Th>
                                        <Th>Peran</Th>
                                        <Th>Dibuat</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {users.data.map((row) => (
                                        <tr key={row.id}>
                                            <Td className="text-kumo-strong">{row.name}</Td>
                                            <Td className="text-kumo-subtle">{row.email}</Td>
                                            <Td className="tabular-nums">{row.organizationCount}</Td>
                                            <Td>
                                                {row.platformAdmin ? (
                                                    <span className="rounded bg-kumo-brand/10 px-1.5 py-0.5 text-[10.5px] font-medium text-kumo-link">
                                                        Platform admin
                                                    </span>
                                                ) : (
                                                    <span className="text-kumo-subtle">Tenant</span>
                                                )}
                                            </Td>
                                            <Td className="text-kumo-subtle">{formatTime(row.createdAt)}</Td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Table>
                            <Pagination paginator={users} />
                        </>
                    )}
                </Card>
            </AdminShell>
        </>
    );
}
