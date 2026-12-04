import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Table, Td, Th } from '../../components/admin-ui';

interface AdminUserRow {
    id: string;
    name: string;
    email: string;
    platformAdmin: boolean;
    organizationCount: number;
    createdAt: string;
}

export default function AdminUsers({ user, users }: { user: AdminUser; users: AdminUserRow[] }) {
    return (
        <>
            <Head title="Admin · Users" />

            <AdminShell user={user} title="Users" description={`${users.length} akun terbaru.`}>
                <Card>
                    {users.length === 0 ? (
                        <Empty>Belum ada User.</Empty>
                    ) : (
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
                                {users.map((row) => (
                                    <tr key={row.id}>
                                        <Td className="text-zinc-100">{row.name}</Td>
                                        <Td className="text-zinc-400">{row.email}</Td>
                                        <Td className="tabular-nums">{row.organizationCount}</Td>
                                        <Td>
                                            {row.platformAdmin ? (
                                                <span className="rounded bg-[#f6821f]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[#f9a45c]">
                                                    Platform admin
                                                </span>
                                            ) : (
                                                <span className="text-zinc-500">Tenant</span>
                                            )}
                                        </Td>
                                        <Td className="text-zinc-500">{formatTime(row.createdAt)}</Td>
                                    </tr>
                                ))}
                            </tbody>
                        </Table>
                    )}
                </Card>
            </AdminShell>
        </>
    );
}
