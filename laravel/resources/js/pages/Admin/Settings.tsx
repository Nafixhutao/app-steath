import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row, Table, Td, Th } from '../../components/admin-ui';

interface OAuthProvider {
    provider: string;
    clientId: string;
    configured: boolean;
    updatedAt: string;
}

interface EmailProvider {
    provider: string;
    enabled: boolean;
    priority: number;
    fromEmail: string;
    fromName: string;
    usedMonth: number;
    monthlyLimit: number;
    usedDay: number;
    dailyLimit: number;
    lastError: string | null;
}

export default function AdminSettings({
    user,
    email,
    oauth,
    mail_driver,
    app_url,
}: {
    user: AdminUser;
    email: EmailProvider[];
    oauth: OAuthProvider[];
    mail_driver: string;
    app_url: string;
}) {
    return (
        <>
            <Head title="Admin · Settings" />

            <AdminShell
                user={user}
                title="Settings"
                description="Konfigurasi platform yang aktif. Secret hanya ditampilkan sebagai status tersimpan."
            >
                <div className="grid gap-4">
                    <Card title="Aplikasi">
                        <Row>
                            <div className="min-w-0 flex-1">
                                <p className="text-[12.5px] text-zinc-300">APP_URL</p>
                                <p className="font-mono text-[11.5px] text-zinc-500">{app_url}</p>
                            </div>
                        </Row>
                        <Row>
                            <div className="min-w-0 flex-1">
                                <p className="text-[12.5px] text-zinc-300">Mail driver</p>
                                <p className="font-mono text-[11.5px] text-zinc-500">{mail_driver}</p>
                            </div>
                        </Row>
                    </Card>

                    <Card title="OAuth">
                        {oauth.length === 0 ? (
                            <Empty>Belum ada provider OAuth.</Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Provider</Th>
                                        <Th>Client ID</Th>
                                        <Th>Diperbarui</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {oauth.map((provider) => (
                                        <tr key={provider.provider}>
                                            <Td className="text-zinc-100 capitalize">{provider.provider}</Td>
                                            <Td className="font-mono text-[11.5px] text-zinc-400">
                                                {provider.clientId}
                                            </Td>
                                            <Td className="text-zinc-500">{formatTime(provider.updatedAt)}</Td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Table>
                        )}
                    </Card>

                    <Card title="Email provider">
                        <Table>
                            <thead>
                                <tr>
                                    <Th>Provider</Th>
                                    <Th>Status</Th>
                                    <Th>Prioritas</Th>
                                    <Th>Kuota</Th>
                                </tr>
                            </thead>
                            <tbody>
                                {email.map((provider) => (
                                    <tr key={provider.provider}>
                                        <Td className="text-zinc-100 capitalize">{provider.provider}</Td>
                                        <Td className="text-zinc-400">{provider.enabled ? 'aktif' : 'nonaktif'}</Td>
                                        <Td className="tabular-nums">{provider.priority}</Td>
                                        <Td className="tabular-nums text-zinc-400">
                                            {provider.usedMonth}/{provider.monthlyLimit} bulan · {provider.usedDay}/
                                            {provider.dailyLimit} hari
                                        </Td>
                                    </tr>
                                ))}
                            </tbody>
                        </Table>
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
