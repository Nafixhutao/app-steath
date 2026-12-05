import { Form, Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row, Table, Td, Th } from '../../components/admin-ui';
import { Button } from '../../components/ui';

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
                                <p className="text-[12.5px] text-kumo-default">APP_URL</p>
                                <p className="font-mono text-[11.5px] text-kumo-subtle">{app_url}</p>
                            </div>
                        </Row>
                        <Row>
                            <div className="min-w-0 flex-1">
                                <p className="text-[12.5px] text-kumo-default">Mail driver</p>
                                <p className="font-mono text-[11.5px] text-kumo-subtle">{mail_driver}</p>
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
                                            <Td className="text-kumo-strong capitalize">{provider.provider}</Td>
                                            <Td className="font-mono text-[11.5px] text-kumo-subtle">
                                                {provider.clientId}
                                            </Td>
                                            <Td className="text-kumo-subtle">{formatTime(provider.updatedAt)}</Td>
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
                                        <Td className="text-kumo-strong capitalize">{provider.provider}</Td>
                                        <Td className="text-kumo-subtle">{provider.enabled ? 'aktif' : 'nonaktif'}</Td>
                                        <Td className="tabular-nums">{provider.priority}</Td>
                                        <Td className="tabular-nums text-kumo-subtle">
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
                                            <Td className="text-[12px] text-kumo-default">{row.toEmail}</Td>
                                            <Td className="max-w-[220px] truncate text-[12px] text-kumo-default">
                                                {row.subject}
                                                {row.lastError && (
                                                    <span className="mt-0.5 block truncate text-[11px] text-kumo-danger">
                                                        {row.lastError}
                                                    </span>
                                                )}
                                            </Td>
                                            <Td>
                                                <StatusBadge status={row.status} />
                                            </Td>
                                            <Td className="text-[12px] capitalize text-kumo-subtle">
                                                {row.provider ?? 'belum ada'}
                                            </Td>
                                            <Td className="tabular-nums text-kumo-subtle">{row.attempts}</Td>
                                            <Td className="text-[11.5px] text-kumo-subtle">
                                                {formatTime(row.createdAt)}
                                            </Td>
                                            <Td>
                                                {row.status !== 'sent' && (
                                                    <Form action={`/admin/email/outbox/${row.id}/retry`} method="post">
                                                        {({ processing }) => (
                                                            <Button
                                                                variant="secondary"
                                                                size="sm"
                                                                type="submit"
                                                                disabled={processing}
                                                            >
                                                                Coba lagi
                                                            </Button>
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
