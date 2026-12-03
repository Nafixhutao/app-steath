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
                    <Card title="Assistant provider" description="Kredensial model untuk Console Assistant.">
                        {assistants.length === 0 ? (
                            <Empty>Belum ada provider assistant.</Empty>
                        ) : (
                            assistants.map((provider) => (
                                <Row key={provider.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-zinc-100">
                                            {provider.label}
                                            {provider.active && (
                                                <span className="ml-2 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-400">
                                                    Aktif
                                                </span>
                                            )}
                                        </p>
                                        <p className="truncate text-[11.5px] text-zinc-500">{provider.baseUrl}</p>
                                    </div>
                                    <div className="text-right text-[11.5px] text-zinc-500">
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
                                        <Td className="text-zinc-100 capitalize">{provider.provider}</Td>
                                        <Td>
                                            <span
                                                className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                                                    provider.enabled
                                                        ? 'bg-emerald-500/10 text-emerald-400'
                                                        : 'bg-white/5 text-zinc-500'
                                                }`}
                                            >
                                                {provider.enabled ? 'aktif' : 'nonaktif'}
                                            </span>
                                            {provider.lastError && (
                                                <p className="mt-1 text-[11px] text-red-400">{provider.lastError}</p>
                                            )}
                                        </Td>
                                        <Td className="tabular-nums">{provider.priority}</Td>
                                        <Td className="tabular-nums">
                                            {provider.usedMonth}/{provider.monthlyLimit}
                                        </Td>
                                        <Td className="tabular-nums">
                                            {provider.usedDay}/{provider.dailyLimit}
                                        </Td>
                                        <Td className="text-zinc-400">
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
