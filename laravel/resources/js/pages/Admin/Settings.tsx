import { Form, Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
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

interface OutboxRow {
    id: string;
    toEmail: string;
    subject: string;
    status: string;
    provider: string | null;
    attempts: number;
    lastError: string | null;
    createdAt: string;
    sentAt: string | null;
}

export default function AdminSettings({
    user,
    email,
    oauth,
    mail_driver,
    app_url,
    outbox,
}: {
    user: AdminUser;
    email: EmailProvider[];
    oauth: OAuthProvider[];
    mail_driver: string;
    app_url: string;
    outbox: OutboxRow[];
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
                    <Card title="Delivery outbox">
                        {outbox.length === 0 ? (
                            <Empty>Belum ada email yang dikirim.</Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Penerima</Th>
                                        <Th>Subjek</Th>
                                        <Th>Status</Th>
                                        <Th>Provider</Th>
                                        <Th>Percobaan</Th>
                                        <Th>Dibuat</Th>
                                        <Th>Aksi</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {outbox.map((row) => (
                                        <tr key={row.id}>
                                            <Td className="text-[12px] text-zinc-200">{row.toEmail}</Td>
                                            <Td className="max-w-[220px] truncate text-[12px] text-zinc-300">
                                                {row.subject}
                                                {row.lastError && (
                                                    <span className="mt-0.5 block truncate text-[11px] text-red-400">
                                                        {row.lastError}
                                                    </span>
                                                )}
                                            </Td>
                                            <Td>
                                                <StatusBadge status={row.status} />
                                            </Td>
                                            <Td className="text-[12px] capitalize text-zinc-400">
                                                {row.provider ?? '—'}
                                            </Td>
                                            <Td className="tabular-nums text-zinc-400">{row.attempts}</Td>
                                            <Td className="text-[11.5px] text-zinc-500">{formatTime(row.createdAt)}</Td>
                                            <Td>
                                                {row.status !== 'sent' && (
                                                    <Form action={`/admin/email/outbox/${row.id}/retry`} method="post">
                                                        {({ processing }) => (
                                                            <button
                                                                type="submit"
                                                                disabled={processing}
                                                                className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
                                                            >
                                                                Coba lagi
                                                            </button>
                                                        )}
                                                    </Form>
                                                )}
                                            </Td>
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
