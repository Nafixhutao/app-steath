import { Form, Head } from '@inertiajs/react';

import ConsoleShell, {
    roleLabel,
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface OrganizationSummary {
    id: string;
    name: string;
    slug: string;
    role: string;
    memberCount: number;
    projectCount: number;
}

export default function OrganizationsIndex({
    user,
    organization,
    member,
    organizations,
    active_id,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    organizations: OrganizationSummary[];
    active_id: string;
}) {
    return (
        <>
            <Head title="Organization" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Organization"
                description="Pindah antar Organization atau buat yang baru."
            >
                <section className="mb-6 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    {organizations.map((entry) => {
                        const active = entry.id === active_id;

                        return (
                            <div
                                key={entry.id}
                                className="flex flex-wrap items-center gap-3 border-b border-white/5 px-4 py-3 last:border-b-0"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] text-zinc-100">
                                        {entry.name}
                                        {active && (
                                            <span className="ml-2 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-400">
                                                Aktif
                                            </span>
                                        )}
                                    </p>
                                    <p className="text-[11.5px] text-zinc-500">
                                        {roleLabel(entry.role)} · {entry.memberCount} anggota · {entry.projectCount}{' '}
                                        project
                                    </p>
                                </div>

                                {active ? (
                                    <span className="text-[11.5px] text-zinc-600">Sedang dipakai</span>
                                ) : (
                                    <Form action="/dashboard/organizations/switch" method="post">
                                        {({ processing }) => (
                                            <>
                                                <input type="hidden" name="organization_id" value={entry.id} />
                                                <button
                                                    type="submit"
                                                    disabled={processing}
                                                    className="rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
                                                >
                                                    Pindah
                                                </button>
                                            </>
                                        )}
                                    </Form>
                                )}
                            </div>
                        );
                    })}
                </section>

                <section className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                    <h2 className="text-[13px] font-semibold text-zinc-300">Organization baru</h2>
                    <p className="mt-1 text-[12.5px] text-zinc-500">
                        Kamu otomatis jadi owner, dan Organization ini langsung dipakai setelah dibuat.
                    </p>
                    <Form
                        action="/dashboard/organizations"
                        method="post"
                        className="mt-4 flex flex-wrap items-end gap-3"
                    >
                        {({ errors, processing }) => (
                            <>
                                <label className="block">
                                    <span className="mb-1 block text-[12px] font-medium text-zinc-300">Nama</span>
                                    <input
                                        name="name"
                                        required
                                        placeholder="Tim Produk"
                                        className="h-[36px] w-[260px] rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100 outline-none focus:border-[#f6821f]"
                                    />
                                    {errors.name && (
                                        <span className="mt-1 block text-[11.5px] text-red-400">{errors.name}</span>
                                    )}
                                </label>
                                <button
                                    type="submit"
                                    disabled={processing}
                                    className="h-[36px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                >
                                    {processing ? 'Membuat…' : 'Buat Organization'}
                                </button>
                            </>
                        )}
                    </Form>
                </section>
            </ConsoleShell>
        </>
    );
}
