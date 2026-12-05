import { Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';

import ConsoleShell, {
    roleLabel,
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { inputClass } from '../../components/ui';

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
                <section className="mb-6 overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    {organizations.map((entry) => {
                        const active = entry.id === active_id;

                        return (
                            <div
                                key={entry.id}
                                className="flex flex-wrap items-center gap-3 border-b border-kumo-hairline px-4 py-3 last:border-b-0"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] text-kumo-strong">
                                        {entry.name}
                                        {active && (
                                            <span className="ml-2 rounded bg-kumo-success-tint px-1.5 py-0.5 text-[10.5px] font-medium text-kumo-success">
                                                Aktif
                                            </span>
                                        )}
                                    </p>
                                    <p className="text-[11.5px] text-kumo-subtle">
                                        {roleLabel(entry.role)} · {entry.memberCount} anggota · {entry.projectCount}{' '}
                                        project
                                    </p>
                                </div>

                                {active ? (
                                    <span className="text-[11.5px] text-kumo-subtle">Sedang dipakai</span>
                                ) : (
                                    <Form action="/dashboard/organizations/switch" method="post">
                                        {({ processing }) => (
                                            <>
                                                <input type="hidden" name="organization_id" value={entry.id} />
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    type="submit"
                                                    disabled={processing}
                                                >
                                                    Pindah
                                                </Button>
                                            </>
                                        )}
                                    </Form>
                                )}
                            </div>
                        );
                    })}
                </section>

                <section className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                    <h2 className="text-[13px] font-semibold text-kumo-default">Organization baru</h2>
                    <p className="mt-1 text-[12.5px] text-kumo-subtle">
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
                                    <span className="mb-1 block text-[12px] font-medium text-kumo-default">Nama</span>
                                    <input
                                        name="name"
                                        required
                                        placeholder="Tim Produk"
                                        aria-invalid={errors.name ? true : undefined}
                                        aria-describedby={errors.name ? 'org-name-error' : undefined}
                                        className={`${inputClass} w-[260px]`}
                                    />
                                    {errors.name && (
                                        <span id="org-name-error" className="mt-1 block text-[11.5px] text-kumo-danger">
                                            {errors.name}
                                        </span>
                                    )}
                                </label>
                                <Button variant="primary" type="submit" disabled={processing}>
                                    {processing ? 'Membuat…' : 'Buat Organization'}
                                </Button>
                            </>
                        )}
                    </Form>
                </section>
            </ConsoleShell>
        </>
    );
}
