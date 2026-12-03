import { Form, Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row } from '../../components/admin-ui';

interface AbuseRow {
    id: string;
    targetUrl: string;
    category: string;
    status: string;
    reporterEmail: string | null;
    createdAt: string;
}

export default function AdminAbuseReports({ user, reports }: { user: AdminUser; reports: AbuseRow[] }) {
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
            </AdminShell>
        </>
    );
}
