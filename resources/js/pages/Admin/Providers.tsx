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
                description="AI provider, OAuth, and email credentials. Secrets are never sent to the browser."
            >
                <div className="grid gap-4">
                    <Card title="Assistant provider" description="Model credentials for the Console Assistant.">
                        {assistants.length === 0 ? (
                            <Empty>No assistant providers yet.</Empty>
                        ) : (
                            assistants.map((provider) => (
                                <Row key={provider.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">
                                            {provider.label}
                                            {provider.active && (
                                                <span className="ml-2 rounded bg-kumo-success-tint px-1.5 py-0.5 text-[10.5px] font-medium text-kumo-success">
                                                    Active
                                                </span>
                                            )}
                                        </p>
                                        <p className="truncate text-[11.5px] text-kumo-subtle">{provider.baseUrl}</p>
                                    </div>
                                    <div className="text-right text-[11.5px] text-kumo-subtle">
                                        <p>{provider.defaultModel ?? 'default model'}</p>
                                        <p>{provider.hasKey ? 'API key stored' : 'no API key'}</p>
                                    </div>
                                </Row>
                            ))
                        )}
                    </Card>

                    <Card title="OAuth" description="Google and GitHub sign-in buttons.">
                        {oauth.length === 0 ? (
                            <Empty>No OAuth provider configured yet.</Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Provider</Th>
                                        <Th>Client ID</Th>
                                        <Th>Updated</Th>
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

                    <Card title="Email" description="Fallback order and sending quotas.">
                        <Table>
                            <thead>
                                <tr>
                                    <Th>Provider</Th>
                                    <Th>Status</Th>
                                    <Th>Priority</Th>
                                    <Th>This month</Th>
                                    <Th>Today</Th>
                                    <Th>From</Th>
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
                                                {provider.enabled ? 'active' : 'inactive'}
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
                                            {provider.fromName} &lt;{provider.fromEmail || 'not set'}&gt;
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
