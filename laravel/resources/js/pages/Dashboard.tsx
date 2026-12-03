import { Form, Head } from '@inertiajs/react';
import type { ReactNode } from 'react';

interface Membership {
    id: string;
    organization_id: string;
    user_id: string;
    role: string;
    created_at: string;
}

interface Organization {
    id: string;
    name: string;
    slug: string;
    logo: string | null;
    created_at: string;
    suspended_at: string | null;
}

interface Props {
    user: {
        id: string;
        name: string;
        email: string;
        platform_admin: boolean;
    };
    organizations: Organization[];
    memberships: Membership[];
    counts: {
        projects: number;
        services: number;
        deployments: number;
    };
}

const phases = [
    {
        name: 'Fase 0 — Spike & baseline',
        state: 'selesai',
        detail: 'schema, sesi, Inertia, schema dump',
    },
    {
        name: 'Fase 1 — Fondasi & auth',
        state: 'berjalan',
        detail: 'signup, login bcrypt, reset, policy',
    },
    {
        name: 'Fase 2 — Domain & dashboard',
        state: 'menunggu',
        detail: 'project, service, deployment, backup',
    },
    { name: 'Fase 3 — Deploy & worker', state: 'menunggu', detail: 'agent seam, job, scheduler' },
    {
        name: 'Fase 4 — Admin Console',
        state: 'menunggu',
        detail: 'metrics, runs, providers, findings',
    },
    { name: 'Fase 5 — AI Chat & Agent', state: 'menunggu', detail: 'SSE, transcript, budget token' },
    { name: 'Fase 6 — Node Agent Rust', state: 'menunggu', detail: 'BuildKit, Caddy, MinIO' },
    { name: 'Fase 7 — Cutover', state: 'menunggu', detail: 'parity, maintenance window, rollback' },
];

export default function Dashboard({ user, organizations, memberships, counts }: Props) {
    return (
        <>
            <Head title="Pengawasan migrasi" />

            <div className="min-h-screen bg-[#08090a] text-zinc-100">
                <header className="border-b border-white/10">
                    <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
                        <div className="flex items-center gap-2.5">
                            <div className="flex size-7 items-center justify-center rounded-md bg-[#f6821f] text-[13px] font-bold text-black">
                                S
                            </div>
                            <span className="text-[14px] font-semibold tracking-tight">Stealth</span>
                            <span className="rounded-full border border-[#f6821f]/30 bg-[#f6821f]/10 px-2 py-0.5 text-[10.5px] font-medium tracking-wide text-[#f9a45c] uppercase">
                                Laravel for Rust
                            </span>
                        </div>

                        <div className="flex items-center gap-4">
                            <div className="text-right">
                                <p className="text-[12.5px] leading-tight font-medium">{user.name}</p>
                                <p className="text-[11.5px] leading-tight text-zinc-500">{user.email}</p>
                            </div>
                            <Form action="/logout" method="post">
                                {({ processing }) => (
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-md border border-white/10 px-2.5 py-1.5 text-[11.5px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200"
                                    >
                                        Keluar
                                    </button>
                                )}
                            </Form>
                        </div>
                    </div>
                </header>

                <main className="mx-auto max-w-5xl px-6 py-8">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <h1 className="text-[22px] font-semibold tracking-tight">Pengawasan migrasi</h1>
                            <p className="mt-1 text-[13px] text-zinc-500">
                                Aplikasi ini membaca salinan database produksi. Console lama tetap mati.
                            </p>
                        </div>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                            <span className="size-1.5 rounded-full bg-emerald-400" />
                            Fase 1 berjalan
                        </span>
                    </div>

                    <section className="mt-6 grid gap-3 sm:grid-cols-3">
                        <Stat label="Project" value={counts.projects} />
                        <Stat label="Service" value={counts.services} />
                        <Stat label="Deployment" value={counts.deployments} />
                    </section>

                    <section className="mt-6 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
                        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                            <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                                Fase migrasi
                            </h2>
                            <ul className="mt-3 divide-y divide-white/5">
                                {phases.map((phase) => (
                                    <li key={phase.name} className="flex items-start justify-between gap-4 py-2.5">
                                        <div>
                                            <p className="text-[13px] font-medium text-zinc-200">{phase.name}</p>
                                            <p className="text-[11.5px] text-zinc-500">{phase.detail}</p>
                                        </div>
                                        <span
                                            className={
                                                phase.state === 'selesai'
                                                    ? 'shrink-0 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300'
                                                    : phase.state === 'berjalan'
                                                      ? 'shrink-0 rounded-full bg-[#f6821f]/15 px-2 py-0.5 text-[10.5px] font-medium text-[#f9a45c]'
                                                      : 'shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[10.5px] text-zinc-500'
                                            }
                                        >
                                            {phase.state}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                            <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                                Organization
                            </h2>
                            <p className="mt-1 text-[11.5px] text-zinc-500">
                                {memberships.length} keanggotaan terbaca dari tabel member.
                            </p>
                            <ul className="mt-3 space-y-2">
                                {organizations.map((organization) => {
                                    const membership = memberships.find(
                                        (member) => member.organization_id === organization.id,
                                    );

                                    return (
                                        <li
                                            key={organization.id}
                                            className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/30 px-3 py-2.5"
                                        >
                                            <div className="min-w-0">
                                                <p className="truncate text-[12.5px] font-medium text-zinc-200">
                                                    {organization.name}
                                                </p>
                                                <p className="truncate text-[11px] text-zinc-500">
                                                    {organization.slug}
                                                </p>
                                            </div>
                                            <span className="shrink-0 rounded-md bg-white/5 px-1.5 py-0.5 text-[10.5px] text-zinc-400">
                                                {membership?.role ?? 'member'}
                                            </span>
                                        </li>
                                    );
                                })}
                                {organizations.length === 0 && (
                                    <li className="text-[12px] text-zinc-500">Tidak ada Organization.</li>
                                )}
                            </ul>
                        </div>
                    </section>

                    <section className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                            Bukti Fase 1
                        </h2>
                        <ul className="mt-3 grid gap-2 text-[12.5px] text-zinc-400 sm:grid-cols-2">
                            <Proof>
                                Signup menyimpan User dengan hash bcrypt dan Organization owner lewat trigger.
                            </Proof>
                            <Proof>Login memakai guard sesi Laravel dengan verifikasi bcrypt.</Proof>
                            <Proof>Reset password mengirim tautan, menyimpan hash baru, dan login ulang.</Proof>
                            <Proof>GET /api/health mengembalikan status, database, dan migrations.</Proof>
                            <Proof>Policy Member memetakan capability use, manage, dan owner.</Proof>
                            <Proof>Logout menghapus sesi dan mengembalikan visitor ke halaman login.</Proof>
                        </ul>
                    </section>
                </main>
            </div>
        </>
    );
}

function Stat({ label, value }: { label: string; value: number }) {
    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3.5">
            <p className="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{label}</p>
            <p className="mt-1 text-[22px] leading-none font-semibold tracking-tight tabular-nums">
                {value.toLocaleString('id-ID')}
            </p>
        </div>
    );
}

function Proof({ children }: { children: ReactNode }) {
    return (
        <li className="flex items-start gap-2 rounded-lg border border-white/5 bg-black/20 px-3 py-2">
            <span className="mt-0.5 text-emerald-400">✓</span>
            <span>{children}</span>
        </li>
    );
}
