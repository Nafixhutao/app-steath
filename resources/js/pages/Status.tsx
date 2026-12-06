import { Head, Link, usePoll } from '@inertiajs/react';

interface PublicIncident {
    id: string;
    title: string;
    severity: string;
    status: string;
    services: string[];
    startedAt: string;
    resolvedAt: string | null;
    latestNote: string | null;
}

const overallLabel: Record<string, { title: string; tone: string; dot: string }> = {
    operational: {
        title: 'Semua sistem beroperasi normal',
        tone: 'text-kumo-success',
        dot: 'bg-kumo-success',
    },
    degraded: {
        title: 'Sebagian layanan mengalami gangguan',
        tone: 'text-kumo-warning',
        dot: 'bg-kumo-warning',
    },
    outage: {
        title: 'Terjadi gangguan layanan utama',
        tone: 'text-kumo-danger',
        dot: 'bg-kumo-danger',
    },
};

function formatTime(value: string | null): string {
    if (!value) return '—';
    return new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function PublicStatus({
    overall,
    database,
    nodes_healthy,
    nodes_total,
    incidents,
}: {
    overall: string;
    database: string;
    nodes_healthy: number;
    nodes_total: number;
    incidents: PublicIncident[];
}) {
    usePoll(15000, { only: ['overall', 'database', 'nodes_healthy', 'nodes_total', 'incidents'] });

    const banner = overallLabel[overall] ?? overallLabel.operational;

    return (
        <>
            <Head title="Status Layanan · Stealth" />

            <main className="min-h-[100dvh] bg-kumo-canvas px-4 py-12 text-kumo-strong">
                <div className="mx-auto max-w-[760px] space-y-6">
                    <header className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h1 className="text-[22px] font-semibold tracking-tight">Status Layanan</h1>
                            <p className="mt-1 text-[13px] text-kumo-subtle">
                                Ringkasan kesehatan platform dan riwayat insiden publik.
                            </p>
                        </div>
                        <Link
                            href="/login"
                            className="text-[12.5px] font-medium text-kumo-link no-underline hover:underline"
                        >
                            Masuk ke dasbor
                        </Link>
                    </header>

                    <section className="flex items-center gap-3 rounded-lg bg-kumo-base p-5 shadow-xs ring ring-kumo-line">
                        <span className={`size-2.5 shrink-0 rounded-full ${banner.dot}`} />
                        <p className={`text-[15px] font-semibold ${banner.tone}`}>{banner.title}</p>
                    </section>

                    <section className="grid gap-3 sm:grid-cols-2">
                        <div className="rounded-lg bg-kumo-base p-4 shadow-xs ring ring-kumo-line">
                            <p className="text-[11.5px] text-kumo-subtle">Control Plane & Database</p>
                            <p className="mt-1 text-[15px] font-semibold capitalize text-kumo-strong">{database}</p>
                        </div>
                        <div className="rounded-lg bg-kumo-base p-4 shadow-xs ring ring-kumo-line">
                            <p className="text-[11.5px] text-kumo-subtle">Node Agent Sehat</p>
                            <p className="mt-1 text-[15px] font-semibold tabular-nums text-kumo-strong">
                                {nodes_healthy} / {nodes_total}
                            </p>
                        </div>
                    </section>

                    <section className="overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                        <div className="border-b border-kumo-line px-5 py-3">
                            <h2 className="text-[13px] font-semibold text-kumo-default">Riwayat Insiden</h2>
                        </div>
                        {incidents.length === 0 ? (
                            <p className="px-5 py-8 text-center text-[12.5px] text-kumo-subtle">
                                Belum ada insiden yang tercatat.
                            </p>
                        ) : (
                            incidents.map((incident) => (
                                <div
                                    key={incident.id}
                                    className="border-b border-kumo-hairline px-5 py-4 last:border-b-0"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-[13.5px] font-medium text-kumo-strong">{incident.title}</p>
                                        <span className="rounded-full bg-kumo-fill px-2.5 py-0.5 text-[11px] font-medium capitalize text-kumo-default">
                                            {incident.severity} · {incident.status}
                                        </span>
                                    </div>
                                    {incident.latestNote && (
                                        <p className="mt-1.5 text-[12.5px] leading-relaxed text-kumo-default">
                                            {incident.latestNote}
                                        </p>
                                    )}
                                    <p className="mt-1.5 text-[11.5px] text-kumo-subtle">
                                        Mulai {formatTime(incident.startedAt)}
                                        {incident.resolvedAt ? ` · Selesai ${formatTime(incident.resolvedAt)}` : ''}
                                    </p>
                                </div>
                            ))
                        )}
                    </section>
                </div>
            </main>
        </>
    );
}
