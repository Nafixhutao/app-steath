import { Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Pagination, type Paginator } from '../../components/pagination';
import { Card, Empty, Row } from '../../components/admin-ui';

interface FindingRow {
    id: string;
    scanner: string;
    severity: string;
    title: string;
    urgent: boolean;
    serviceName: string;
    createdAt: string;
}

export default function AdminFindings({ user, findings }: { user: AdminUser; findings: Paginator<FindingRow> }) {
    return (
        <>
            <Head title="Admin · Findings" />

            <AdminShell user={user} title="Findings" description={`${findings.total} temuan scan, urgent lebih dulu.`}>
                <Card>
                    {findings.data.length === 0 ? (
                        <Empty>Belum ada temuan scan.</Empty>
                    ) : (
                        <>
                            {findings.data.map((finding) => (
                                <Row key={finding.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">{finding.title}</p>
                                        <p className="text-[11.5px] text-kumo-subtle">
                                            {finding.serviceName} · {finding.scanner} · {formatTime(finding.createdAt)}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {finding.urgent && (
                                            <span className="rounded bg-kumo-danger-tint px-1.5 py-0.5 text-[10.5px] font-medium text-kumo-danger">
                                                urgent
                                            </span>
                                        )}
                                        <StatusBadge status={finding.severity} />
                                    </div>
                                </Row>
                            ))}
                            <Pagination paginator={findings} />
                        </>
                    )}
                </Card>
            </AdminShell>
        </>
    );
}
