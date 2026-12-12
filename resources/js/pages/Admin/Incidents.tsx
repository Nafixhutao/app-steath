import { Form, Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row } from '../../components/admin-ui';
import { Button, inputClass, statusLabel } from '../../components/ui';

const extraStatusLabels: Record<string, string> = {
    info: 'Info',
};

function incidentStatusLabel(status: string): string {
    return extraStatusLabels[status] ?? statusLabel(status);
}

interface IncidentRow {
    id: string;
    title: string;
    severity: string;
    status: string;
    services: unknown;
    startedAt: string;
    resolvedAt: string | null;
}

export default function AdminIncidents({ user, incidents }: { user: AdminUser; incidents: IncidentRow[] }) {
    return (
        <>
            <Head title="Admin · Incidents" />

            <AdminShell user={user} title="Incidents" description="Platform incidents and the Status Page.">
                <Card title="Create incident">
                    <Form action="/admin/incidents" method="post" className="flex flex-wrap items-end gap-2 px-4 py-4">
                        {({ errors, processing }) => (
                            <>
                                <label className="block">
                                    <span className="mb-1 block text-[11.5px] text-kumo-subtle">Judul</span>
                                    <input
                                        name="title"
                                        required
                                        placeholder="Database lambat"
                                        aria-invalid={errors.title ? true : undefined}
                                        aria-describedby={errors.title ? 'incident-title-error' : undefined}
                                        className={`${inputClass} w-[240px]`}
                                    />
                                    {errors.title && (
                                        <span
                                            id="incident-title-error"
                                            className="mt-1 block text-[11px] text-kumo-danger"
                                        >
                                            {errors.title}
                                        </span>
                                    )}
                                </label>
                                <label className="block">
                                    <span className="mb-1 block text-[11.5px] text-kumo-subtle">Severity</span>
                                    <select name="severity" defaultValue="warning" className={inputClass}>
                                        <option value="info">{incidentStatusLabel('info')}</option>
                                        <option value="warning">{incidentStatusLabel('warning')}</option>
                                        <option value="critical">{incidentStatusLabel('critical')}</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="mb-1 block text-[11.5px] text-kumo-subtle">Service</span>
                                    <input
                                        name="services"
                                        placeholder="api, web (comma separated)"
                                        className={`${inputClass} w-[200px]`}
                                    />
                                </label>
                                <label className="block flex-1">
                                    <span className="mb-1 block text-[11.5px] text-kumo-subtle">Note</span>
                                    <input
                                        name="message"
                                        placeholder="Starting context"
                                        className={`${inputClass} w-full`}
                                    />
                                </label>
                                <Button variant="primary" type="submit" disabled={processing}>
                                    {processing ? 'Creating…' : 'Create'}
                                </Button>
                            </>
                        )}
                    </Form>
                </Card>

                <div className="mt-4">
                    <Card title="Incident list">
                        {incidents.length === 0 ? (
                            <Empty>No incidents yet.</Empty>
                        ) : (
                            incidents.map((incident) => (
                                <Row key={incident.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">{incident.title}</p>
                                        <p className="text-[11.5px] text-kumo-subtle">
                                            Started {formatTime(incident.startedAt)}
                                            {incident.resolvedAt
                                                ? ` · resolved ${formatTime(incident.resolvedAt)}`
                                                : ''}
                                        </p>
                                        {Array.isArray(incident.services) && incident.services.length > 0 && (
                                            <p className="mt-0.5 truncate text-[11px] text-kumo-subtle">
                                                {(incident.services as string[]).join(', ')}
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <StatusBadge status={incident.severity} />
                                        <StatusBadge status={incident.status} />
                                        <Form
                                            action={`/admin/incidents/${incident.id}`}
                                            method="patch"
                                            className="flex items-center gap-1.5"
                                        >
                                            {({ processing }) => (
                                                <>
                                                    <select
                                                        name="status"
                                                        aria-label="Incident status"
                                                        defaultValue={incident.status}
                                                        className={inputClass}
                                                    >
                                                        <option value="investigating">
                                                            {incidentStatusLabel('investigating')}
                                                        </option>
                                                        <option value="identified">
                                                            {incidentStatusLabel('identified')}
                                                        </option>
                                                        <option value="monitoring">
                                                            {incidentStatusLabel('monitoring')}
                                                        </option>
                                                        <option value="resolved">
                                                            {incidentStatusLabel('resolved')}
                                                        </option>
                                                    </select>
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        type="submit"
                                                        disabled={processing}
                                                    >
                                                        Save
                                                    </Button>
                                                </>
                                            )}
                                        </Form>
                                    </div>
                                </Row>
                            ))
                        )}
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
