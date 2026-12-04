import { Form, Head } from '@inertiajs/react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { Card, Empty, Row } from '../../components/admin-ui';

interface IncidentRow {
    id: string;
    title: string;
    severity: string;
    status: string;
    services: unknown;
    startedAt: string;
    resolvedAt: string | null;
}

const inputClass =
    'h-[34px] rounded-md border border-white/10 bg-black/40 px-2.5 text-[12.5px] text-zinc-100 outline-none focus:border-[#f6821f]';

export default function AdminIncidents({ user, incidents }: { user: AdminUser; incidents: IncidentRow[] }) {
    return (
        <>
            <Head title="Admin · Incidents" />

            <AdminShell user={user} title="Incidents" description="Insiden platform dan Status Page.">
                <Card title="Buat insiden">
                    <Form action="/admin/incidents" method="post" className="flex flex-wrap items-end gap-2 px-4 py-4">
                        {({ errors, processing }) => (
                            <>
                                <label className="block">
                                    <span className="mb-1 block text-[11.5px] text-zinc-400">Judul</span>
                                    <input
                                        name="title"
                                        required
                                        placeholder="Database lambat"
                                        className={`${inputClass} w-[240px]`}
                                    />
                                    {errors.title && (
                                        <span className="mt-1 block text-[11px] text-red-400">{errors.title}</span>
                                    )}
                                </label>
                                <label className="block">
                                    <span className="mb-1 block text-[11.5px] text-zinc-400">Severity</span>
                                    <select name="severity" defaultValue="warning" className={inputClass}>
                                        <option value="info">info</option>
                                        <option value="warning">warning</option>
                                        <option value="critical">critical</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="mb-1 block text-[11.5px] text-zinc-400">Service</span>
                                    <input
                                        name="services"
                                        placeholder="api, web (pisahkan koma)"
                                        className={`${inputClass} w-[200px]`}
                                    />
                                </label>
                                <label className="block flex-1">
                                    <span className="mb-1 block text-[11.5px] text-zinc-400">Catatan</span>
                                    <input
                                        name="message"
                                        placeholder="Konteks awal"
                                        className={`${inputClass} w-full`}
                                    />
                                </label>
                                <button
                                    type="submit"
                                    disabled={processing}
                                    className="h-[34px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                >
                                    {processing ? 'Membuat…' : 'Buat'}
                                </button>
                            </>
                        )}
                    </Form>
                </Card>

                <div className="mt-4">
                    <Card title="Daftar insiden">
                        {incidents.length === 0 ? (
                            <Empty>Belum ada insiden.</Empty>
                        ) : (
                            incidents.map((incident) => (
                                <Row key={incident.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-zinc-100">{incident.title}</p>
                                        <p className="text-[11.5px] text-zinc-500">
                                            Mulai {formatTime(incident.startedAt)}
                                            {incident.resolvedAt ? ` · selesai ${formatTime(incident.resolvedAt)}` : ''}
                                        </p>
                                        {Array.isArray(incident.services) && incident.services.length > 0 && (
                                            <p className="mt-0.5 truncate text-[11px] text-zinc-600">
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
                                                        defaultValue={incident.status}
                                                        className="h-[30px] rounded-md border border-white/10 bg-black/40 px-1.5 text-[11.5px] text-zinc-300 outline-none focus:border-[#f6821f]"
                                                    >
                                                        <option value="investigating">investigating</option>
                                                        <option value="identified">identified</option>
                                                        <option value="monitoring">monitoring</option>
                                                        <option value="resolved">resolved</option>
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
                </div>
            </AdminShell>
        </>
    );
}
