import { Form, Head, Link } from '@inertiajs/react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface DnsInstruction {
    name: string;
    value: string | null;
}

interface CustomDomainSummary {
    id: string;
    serviceId: string;
    serviceName: string;
    projectId: string;
    projectName: string;
    hostname: string;
    status: string;
    certificateStatus: string;
    verifiedAt: string | null;
    lastError: string | null;
    instructions: {
        txt: DnsInstruction;
        a: DnsInstruction;
        cname: DnsInstruction;
    };
    createdAt: string;
    updatedAt: string;
}

interface ServiceOption {
    id: string;
    name: string;
    projectId: string;
}

const statusLabel: Record<string, string> = {
    pending: 'Menunggu verifikasi',
    active: 'Aktif',
    failed: 'Gagal',
};

const statusDot: Record<string, string> = {
    pending: 'bg-amber-400',
    active: 'bg-emerald-400',
    failed: 'bg-red-400',
};

const inputClass =
    'h-[36px] w-full rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]';

export default function DomainsIndex({
    user,
    organization,
    member,
    domains,
    services,
    can_manage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    domains: CustomDomainSummary[];
    services: ServiceOption[];
    can_manage: boolean;
}) {
    const available = services.filter((service) => !domains.some((domain) => domain.serviceId === service.id));

    return (
        <>
            <Head title="Domain" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Domain"
                description={`Custom Domain untuk ${organization.name}`}
            >
                {can_manage && available.length > 0 && (
                    <section className="mb-6 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold text-zinc-300">Tambah Custom Domain</h2>
                        <p className="mt-1 text-[12.5px] text-zinc-500">
                            Satu Service punya satu Custom Domain. Verifikasi lewat TXT record sebelum domain diarahkan
                            ke platform.
                        </p>
                        <Form action="/dashboard/domains" method="post" className="mt-4 flex flex-wrap items-end gap-3">
                            {({ errors, processing }) => (
                                <>
                                    <label className="block">
                                        <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                            Service
                                        </span>
                                        <select name="service_id" required className={inputClass}>
                                            <option value="">Pilih Service</option>
                                            {available.map((service) => (
                                                <option key={service.id} value={service.id}>
                                                    {service.name}
                                                </option>
                                            ))}
                                        </select>
                                        {errors.service_id && (
                                            <span className="mt-1 block text-[11.5px] text-red-400">
                                                {errors.service_id}
                                            </span>
                                        )}
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                            Hostname
                                        </span>
                                        <input
                                            name="hostname"
                                            required
                                            placeholder="app.example.com"
                                            className={inputClass}
                                        />
                                        {errors.hostname && (
                                            <span className="mt-1 block text-[11.5px] text-red-400">
                                                {errors.hostname}
                                            </span>
                                        )}
                                    </label>
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="h-[36px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                    >
                                        {processing ? 'Menyimpan…' : 'Tambah Domain'}
                                    </button>
                                </>
                            )}
                        </Form>
                    </section>
                )}

                {domains.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-6 py-14 text-center">
                        <h2 className="text-[15px] font-medium">Belum ada Custom Domain</h2>
                        <p className="mx-auto mt-1 max-w-md text-[12.5px] text-zinc-500">
                            Service tetap bisa diakses lewat Platform Subdomain. Custom Domain dibutuhkan bila aplikasi
                            harus memakai nama milik sendiri.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-4">
                        {domains.map((domain) => (
                            <section key={domain.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span
                                                className={`size-1.5 rounded-full ${statusDot[domain.status] ?? 'bg-zinc-600'}`}
                                            />
                                            <h2 className="font-mono text-[14px] font-medium text-zinc-100">
                                                {domain.hostname}
                                            </h2>
                                        </div>
                                        <p className="mt-1 text-[12px] text-zinc-500">
                                            <Link
                                                href={`/dashboard/services/${domain.serviceId}`}
                                                className="text-zinc-400 no-underline hover:text-zinc-200"
                                            >
                                                {domain.serviceName}
                                            </Link>{' '}
                                            · {domain.projectName} · {statusLabel[domain.status] ?? domain.status} ·
                                            sertifikat {domain.certificateStatus}
                                        </p>
                                    </div>
                                    {can_manage && (
                                        <div className="flex items-center gap-2">
                                            <Form
                                                action={`/dashboard/services/${domain.serviceId}/domain/verify`}
                                                method="post"
                                            >
                                                {({ processing }) => (
                                                    <button
                                                        type="submit"
                                                        disabled={processing}
                                                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
                                                    >
                                                        Verifikasi
                                                    </button>
                                                )}
                                            </Form>
                                            <Form
                                                action={`/dashboard/services/${domain.serviceId}/domain`}
                                                method="delete"
                                            >
                                                {({ processing }) => (
                                                    <button
                                                        type="submit"
                                                        disabled={processing}
                                                        className="rounded-md border border-red-500/30 px-3 py-1.5 text-[12px] text-red-300 transition hover:bg-red-500/10 disabled:opacity-50"
                                                    >
                                                        Hapus
                                                    </button>
                                                )}
                                            </Form>
                                        </div>
                                    )}
                                </div>

                                {domain.lastError && (
                                    <p className="mt-3 rounded-md border border-amber-500/20 bg-amber-500/[0.06] px-3 py-2 text-[12px] text-amber-200">
                                        {domain.lastError}
                                    </p>
                                )}

                                <div className="mt-4 grid gap-2 rounded-md border border-white/10 bg-black/30 p-3 font-mono text-[11.5px]">
                                    <DnsRow
                                        type="TXT"
                                        name={domain.instructions.txt.name}
                                        value={domain.instructions.txt.value}
                                    />
                                    <DnsRow
                                        type="CNAME"
                                        name={domain.instructions.cname.name}
                                        value={domain.instructions.cname.value}
                                    />
                                    {domain.instructions.a.value && (
                                        <DnsRow
                                            type="A"
                                            name={domain.instructions.a.name}
                                            value={domain.instructions.a.value}
                                        />
                                    )}
                                </div>
                            </section>
                        ))}
                    </div>
                )}
            </ConsoleShell>
        </>
    );
}

function DnsRow({ type, name, value }: { type: string; name: string; value: string | null }) {
    return (
        <div className="grid grid-cols-[52px_1fr_auto] gap-2 text-zinc-400">
            <span className="text-zinc-500">{type}</span>
            <span className="truncate">{name}</span>
            <span className="text-zinc-300">{value ?? '—'}</span>
        </div>
    );
}
