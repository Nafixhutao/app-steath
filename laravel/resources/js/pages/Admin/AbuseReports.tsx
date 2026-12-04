import { Form, Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row, Table, Td, Th } from '../../components/admin-ui';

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
    reports: AbuseRow[];
    resources: AdminResource[];
    query: string;
}) {
    return (
        <>
            <Head title="Admin · Abuse" />

            <AdminShell user={user} title="Abuse reports" description="Laporan penyalahgunaan yang masuk.">
                <Card>
                    {reports.length === 0 ? (
                        <Empty>Belum ada laporan.</Empty>
                    ) : (
                        reports.map((report) => (
                            <Row key={report.id}>
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] text-zinc-100">{report.targetUrl}</p>
                                    <p className="text-[11.5px] text-zinc-500">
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
                                                    defaultValue={report.status}
                                                    className="h-[30px] rounded-md border border-white/10 bg-black/40 px-1.5 text-[11.5px] text-zinc-300 outline-none focus:border-[#f6821f]"
                                                >
                                                    <option value="new">new</option>
                                                    <option value="triaged">triaged</option>
                                                    <option value="resolved">resolved</option>
                                                    <option value="dismissed">dismissed</option>
                                                </select>
                                                <button
                                                    type="submit"
                                                    disabled={processing}
                                                    className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
                                                >
                                                    Simpan
                                                </button>
                                            </>
                                        )}
                                    </Form>
                                </div>
                            </Row>
                        ))
                    )}
                </Card>

                <div className="mt-8">
                    <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                        Cross-organization search
                    </h2>
                    <p className="mb-3 text-[12px] text-zinc-500">
                        Cari Organization atau Service, lalu tangguhkan atau pulihkan.
                    </p>

                    <form method="get" action="/admin/abuse-reports" className="mb-3 flex gap-2">
                        <input
                            type="search"
                            name="q"
                            defaultValue={query}
                            placeholder="Nama Organization, slug, Service, atau hostname"
                            className="h-[34px] min-w-0 flex-1 rounded-md border border-white/10 bg-black/40 px-2.5 text-[12.5px] text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-[#f6821f]"
                        />
                        <button
                            type="submit"
                            className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 transition hover:border-white/20 hover:text-white"
                        >
                            Cari
                        </button>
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
                                                className="border-t border-white/[0.06]"
                                            >
                                                <Td>
                                                    <p className="text-[12.5px] text-zinc-200">
                                                        {resource.organizationName}
                                                    </p>
                                                    <p className="text-[11px] text-zinc-500">
                                                        {resource.organizationSlug}
                                                    </p>
                                                </Td>
                                                <Td>
                                                    {resource.serviceId ? (
                                                        <>
                                                            <p className="text-[12.5px] text-zinc-200">
                                                                {resource.serviceName}
                                                            </p>
                                                            <p className="text-[11px] text-zinc-500">
                                                                {resource.platformHostname}
                                                            </p>
                                                        </>
                                                    ) : (
                                                        <span className="text-[12px] text-zinc-600">—</span>
                                                    )}
                                                </Td>
                                                <Td>
                                                    {organizationSuspended ? (
                                                        <span className="text-[11.5px] text-amber-400">
                                                            Organization ditangguhkan
                                                        </span>
                                                    ) : resource.status ? (
                                                        <StatusBadge status={resource.status} />
                                                    ) : (
                                                        <span className="text-[12px] text-zinc-600">—</span>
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
                    <button
                        type="submit"
                        disabled={processing}
                        className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
                    >
                        {label}
                    </button>
                </>
            )}
        </Form>
    );
}
