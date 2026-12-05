import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row, Table, Td, Th } from '../../components/admin-ui';

interface AssistantProvider {
    id: string;
    label: string;
    baseUrl: string;
    defaultModel: string | null;
    active: boolean;
    hasKey: boolean;
    createdAt: string;
}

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

export default function AdminProviders({
    user,
    assistants,
    oauth,
    email,
}: {
    user: AdminUser;
    assistants: AssistantProvider[];
    oauth: OAuthProvider[];
    email: EmailProvider[];
}) {
    return (
        <>
            <Head title="Admin · Providers" />

            <AdminShell
                user={user}
                title="Providers"
                description="Kredensial provider AI, OAuth, dan email. Secret tidak pernah dikirim ke browser."
            >
                <div className="grid gap-4">
                    <Card title="Provider asisten" description="Kredensial model untuk Console Assistant.">
                        {assistants.length === 0 ? (
                            <Empty>Belum ada provider asisten.</Empty>
                        ) : (
                            assistants.map((provider) => (
                                <Row key={provider.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">
                                            {provider.label}
                                            {provider.active && (
                                                <span className="ml-2 rounded bg-kumo-success-tint px-1.5 py-0.5 text-[10.5px] font-medium text-kumo-success">
                                                    Aktif
                                                </span>
                                            )}
                                        </p>
                                        <p className="truncate text-[11.5px] text-kumo-subtle">{provider.baseUrl}</p>
                                    </div>
                                    <div className="text-right text-[11.5px] text-kumo-subtle">
                                        <p>{provider.defaultModel ?? 'model bawaan'}</p>
                                        <p>{provider.hasKey ? 'API key tersimpan' : 'tanpa API key'}</p>
                                    </div>
                                </Row>
                            ))
                        )}
                    </Card>

                    <Card title="OAuth" description="Tombol masuk Google dan GitHub.">
                        {oauth.length === 0 ? (
                            <Empty>Belum ada provider OAuth yang dikonfigurasi.</Empty>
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

                    <Card title="Email" description="Urutan fallback dan kuota pengiriman.">
                        <Table>
                            <thead>
                                <tr>
                                    <Th>Provider</Th>
                                    <Th>Status</Th>
                                    <Th>Prioritas</Th>
                                    <Th>Bulan ini</Th>
                                    <Th>Hari ini</Th>
                                    <Th>Dari</Th>
                                </tr>
                            </thead>
                            <tbody>
                                {email.map((provider) => (
                                    <tr key={provider.provider}>
                                        <Td className="text-kumo-strong capitalize">{provider.provider}</Td>
                                        <Td>
                                            <span
                                                className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                                                    provider.enabled
                                                        ? 'bg-kumo-success-tint text-kumo-success'
                                                        : 'bg-kumo-tint text-kumo-subtle'
                                                }`}
                                            >
                                                {provider.enabled ? 'aktif' : 'nonaktif'}
                                            </span>
                                            {provider.lastError && (
                                                <p className="mt-1 text-[11px] text-kumo-danger">
                                                    {provider.lastError}
                                                </p>
                                            )}
                                        </Td>
                                        <Td className="tabular-nums">{provider.priority}</Td>
                                        <Td className="tabular-nums">
                                            {provider.usedMonth}/{provider.monthlyLimit}
                                        </Td>
                                        <Td className="tabular-nums">
                                            {provider.usedDay}/{provider.dailyLimit}
                                        </Td>
                                        <Td className="text-kumo-subtle">
                                            {provider.fromName} &lt;{provider.fromEmail || 'belum diisi'}&gt;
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
