import { Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';

import ConsoleShell, {
    roleLabel,
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { Card, CardDescription, CardTitle, FieldError, FieldLabel, inputClass } from '../../components/ui';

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
                description="Switch between Organizations or create a new one."
            >
                <Card as="section" className="mb-6 overflow-hidden">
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
                                                Active
                                            </span>
                                        )}
                                    </p>
                                    <p className="text-[11.5px] text-kumo-subtle">
                                        {roleLabel(entry.role)} · {entry.memberCount} members · {entry.projectCount}{' '}
                                        project
                                    </p>
                                </div>

                                {active ? (
                                    <span className="text-[11.5px] text-kumo-subtle">In use</span>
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
                </Card>

                <Card as="section" padding="lg">
                    <CardTitle>New Organization</CardTitle>
                    <CardDescription>
                        You become the owner automatically, and this Organization is used right after it is created.
                    </CardDescription>
                    <Form
                        action="/dashboard/organizations"
                        method="post"
                        className="mt-4 flex flex-wrap items-end gap-3"
                    >
                        {({ errors, processing }) => (
                            <>
                                <label className="block">
                                    <FieldLabel>Name</FieldLabel>
                                    <input
                                        name="name"
                                        required
                                        placeholder="Tim Produk"
                                        aria-invalid={errors.name ? true : undefined}
                                        aria-describedby={errors.name ? 'org-name-error' : undefined}
                                        className={`${inputClass} w-[260px]`}
                                    />
                                    {errors.name && <FieldError id="org-name-error">{errors.name}</FieldError>}
                                </label>
                                <Button variant="primary" type="submit" disabled={processing}>
                                    {processing ? 'Creating…' : 'Create Organization'}
                                </Button>
                            </>
                        )}
                    </Form>
                </Card>
            </ConsoleShell>
        </>
    );
}
