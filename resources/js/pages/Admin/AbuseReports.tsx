import { Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Pagination, type Paginator } from '../../components/pagination';
import { Card, Empty, Row, Table, Td, Th } from '../../components/admin-ui';
import { inputClass, statusLabel } from '../../components/ui';

const reportStatusLabels: Record<string, string> = {
    new: 'Baru',
    dismissed: 'Diabaikan',
};

function reportStatusLabel(status: string): string {
    return reportStatusLabels[status] ?? statusLabel(status);
}

interface AbuseRow {
    id: string;
    targetUrl: string;
    category: string;
    status: string;
    reporterEmail: string | null;
    createdAt: string;
}

interface AdminResource {
    organizationId: string;
    organizationName: string;
    organizationSlug: string;
    suspendedAt: string | null;
    serviceId: string | null;
    serviceName: string | null;
    platformHostname: string | null;
    status: string | null;
}

export default function AdminAbuseReports({
    user,
    reports,
    resources,
    query,
}: {
    user: AdminUser;
    reports: Paginator<AbuseRow>;
    resources: AdminResource[];
    query: string;
}) {
    return (
        <>
            <Head title="Admin · Abuse" />

            <AdminShell user={user} title="Laporan abuse" description="Laporan penyalahgunaan yang masuk.">
                <Card>
                    {reports.data.length === 0 ? (
                        <Empty>Belum ada laporan.</Empty>
                    ) : (
                        <>
                            {reports.data.map((report) => (
                                <Row key={report.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">{report.targetUrl}</p>
                                        <p className="text-[11.5px] text-kumo-subtle">
                                            {report.category} · {report.reporterEmail ?? 'anonim'} ·{' '}
                                            {formatTime(report.createdAt)}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <StatusBadge status={report.status} />
                                        <Form
                                            action={`/admin/abuse-reports/${report.id}`}
                                            method="patch"
                                            className="flex items-center gap-1.5"
                                        >
                                            {({ processing }) => (
                                                <>
                                                    <select
                                                        name="status"
                                                        aria-label="Status laporan"
                                                        defaultValue={report.status}
                                                        className={inputClass}
                                                    >
                                                        <option value="new">{reportStatusLabel('new')}</option>
                                                        <option value="triaged">{reportStatusLabel('triaged')}</option>
                                                        <option value="resolved">
                                                            {reportStatusLabel('resolved')}
                                                        </option>
                                                        <option value="dismissed">
                                                            {reportStatusLabel('dismissed')}
                                                        </option>
                                                    </select>
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        type="submit"
                                                        disabled={processing}
                                                    >
                                                        Simpan
                                                    </Button>
                                                </>
                                            )}
                                        </Form>
                                    </div>
                                </Row>
                            ))}
                            <Pagination paginator={reports} />
                        </>
                    )}
                </Card>

                <div className="mt-8">
                    <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                        Cari lintas Organization
                    </h2>
                    <p className="mb-3 text-[12px] text-kumo-subtle">
                        Cari Organization atau Service, lalu tangguhkan atau pulihkan.
                    </p>

                    <form method="get" action="/admin/abuse-reports" className="mb-3 flex gap-2">
                        <input
                            type="search"
                            name="q"
                            aria-label="Cari Organization atau Service"
                            defaultValue={query}
                            placeholder="Nama Organization, slug, Service, atau hostname"
                            className={`${inputClass} min-w-0 flex-1`}
                        />
                        <Button variant="secondary" size="sm" type="submit">
                            Cari
                        </Button>
                    </form>

                    <Card>
                        {query.trim().length === 0 ? (
                            <Empty>Ketik minimal satu karakter untuk mencari.</Empty>
                        ) : resources.length === 0 ? (
                            <Empty>Tidak ada Organization atau Service yang cocok.</Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Organization</Th>
                                        <Th>Service</Th>
                                        <Th>Status</Th>
                                        <Th>Aksi</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {resources.map((resource) => {
                                        const organizationSuspended = resource.suspendedAt !== null;
                                        const serviceSuspended = resource.status === 'suspended';

                                        return (
                                            <tr
                                                key={`${resource.organizationId}:${resource.serviceId ?? 'org'}`}
                                                className="border-t border-kumo-hairline"
                                            >
                                                <Td>
                                                    <p className="text-[12.5px] text-kumo-default">
                                                        {resource.organizationName}
                                                    </p>
                                                    <p className="text-[11px] text-kumo-subtle">
                                                        {resource.organizationSlug}
                                                    </p>
                                                </Td>
                                                <Td>
                                                    {resource.serviceId ? (
                                                        <>
                                                            <p className="text-[12.5px] text-kumo-default">
                                                                {resource.serviceName}
                                                            </p>
                                                            <p className="text-[11px] text-kumo-subtle">
                                                                {resource.platformHostname}
                                                            </p>
                                                        </>
                                                    ) : (
                                                        <span className="text-[12px] text-kumo-subtle">belum ada</span>
                                                    )}
                                                </Td>
                                                <Td>
                                                    {organizationSuspended ? (
                                                        <span className="text-[11.5px] text-kumo-warning">
                                                            Organization ditangguhkan
                                                        </span>
                                                    ) : resource.status ? (
                                                        <StatusBadge status={resource.status} />
                                                    ) : (
                                                        <span className="text-[12px] text-kumo-subtle">belum ada</span>
                                                    )}
                                                </Td>
                                                <Td>
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <SuspensionForm
                                                            action={`/admin/suspensions/organizations/${resource.organizationId}`}
                                                            label={
                                                                organizationSuspended
                                                                    ? 'Pulihkan Organization'
                                                                    : 'Tangguhkan Organization'
                                                            }
                                                            value={organizationSuspended ? 'unsuspend' : 'suspend'}
                                                        />
                                                        {resource.serviceId && !organizationSuspended && (
                                                            <SuspensionForm
                                                                action={`/admin/suspensions/services/${resource.serviceId}`}
                                                                label={
                                                                    serviceSuspended
                                                                        ? 'Pulihkan Service'
                                                                        : 'Tangguhkan Service'
                                                                }
                                                                value={serviceSuspended ? 'unsuspend' : 'suspend'}
                                                            />
                                                        )}
                                                    </div>
                                                </Td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </Table>
                        )}
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}

function SuspensionForm({ action, label, value }: { action: string; label: string; value: string }) {
    return (
        <Form action={action} method="post">
            {({ processing }) => (
                <>
                    <input type="hidden" name="action" value={value} />
                    <Button variant="secondary" size="sm" type="submit" disabled={processing}>
                        {label}
                    </Button>
                </>
            )}
        </Form>
    );
}
