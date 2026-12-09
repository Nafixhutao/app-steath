import { Banner, Button } from '@cloudflare/kumo';
import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import {
    Card,
    CardDescription,
    CardTitle,
    ConfirmModal,
    Empty,
    FieldError,
    FieldLabel,
    inputClass,
} from '../../components/ui';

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
    pending: 'Awaiting verification',
    active: 'Active',
    failed: 'Failed',
};

const statusDot: Record<string, string> = {
    pending: 'bg-kumo-warning',
    active: 'bg-kumo-success',
    failed: 'bg-kumo-danger',
};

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
    const [deleting, setDeleting] = useState<CustomDomainSummary | null>(null);

    return (
        <>
            <Head title="Domain" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Domain"
                description={`Custom Domains for ${organization.name}`}
            >
                {can_manage && available.length > 0 && (
                    <Card as="section" padding="lg" className="mb-6">
                        <CardTitle>Add Custom Domain</CardTitle>
                        <CardDescription>
                            A Service has one Custom Domain. Verify it through a TXT record before the domain is pointed
                            at the platform.
                        </CardDescription>
                        <Form action="/dashboard/domains" method="post" className="mt-4 flex flex-wrap items-end gap-3">
                            {({ errors, processing }) => (
                                <>
                                    <label className="block">
                                        <FieldLabel>Service</FieldLabel>
                                        <select
                                            name="service_id"
                                            required
                                            aria-invalid={errors.service_id ? true : undefined}
                                            aria-describedby={errors.service_id ? 'domain-service-error' : undefined}
                                            className={inputClass}
                                        >
                                            <option value="">Select a Service</option>
                                            {available.map((service) => (
                                                <option key={service.id} value={service.id}>
                                                    {service.name}
                                                </option>
                                            ))}
                                        </select>
                                        {errors.service_id && (
                                            <FieldError id="domain-service-error">{errors.service_id}</FieldError>
                                        )}
                                    </label>
                                    <label className="block">
                                        <FieldLabel>Hostname</FieldLabel>
                                        <input
                                            name="hostname"
                                            required
                                            placeholder="app.example.com"
                                            aria-invalid={errors.hostname ? true : undefined}
                                            aria-describedby={errors.hostname ? 'domain-hostname-error' : undefined}
                                            className={inputClass}
                                        />
                                        {errors.hostname && (
                                            <FieldError id="domain-hostname-error">{errors.hostname}</FieldError>
                                        )}
                                    </label>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Saving…' : 'Add Domain'}
                                    </Button>
                                </>
                            )}
                        </Form>
                    </Card>
                )}

                {domains.length === 0 ? (
                    <Card>
                        <Empty
                            title="No Custom Domains yet"
                            hint="The Service stays reachable through its Platform Subdomain. A Custom Domain is needed when the app must use its own name."
                        />
                    </Card>
                ) : (
                    <div className="space-y-4">
                        {domains.map((domain) => (
                            <Card as="section" key={domain.id} padding="lg">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span
                                                className={`size-1.5 rounded-full ${statusDot[domain.status] ?? 'bg-kumo-interact'}`}
                                            />
                                            <h2 className="font-mono text-[14px] font-medium text-kumo-strong">
                                                {domain.hostname}
                                            </h2>
                                        </div>
                                        <p className="mt-1 text-[12px] text-kumo-subtle">
                                            <Link
                                                href={`/dashboard/services/${domain.serviceId}`}
                                                className="text-kumo-subtle no-underline hover:text-kumo-default"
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
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        type="submit"
                                                        disabled={processing}
                                                    >
                                                        Verify
                                                    </Button>
                                                )}
                                            </Form>
                                            <Button
                                                variant="secondary-destructive"
                                                type="button"
                                                onClick={() => setDeleting(domain)}
                                            >
                                                Delete
                                            </Button>
                                        </div>
                                    )}
                                </div>

                                {domain.lastError && (
                                    <Banner className="mt-3" size="sm" variant="alert" description={domain.lastError} />
                                )}

                                <div className="mt-4 grid gap-2 rounded-md bg-kumo-control ring ring-kumo-hairline p-3 font-mono text-[11.5px]">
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
                            </Card>
                        ))}
                    </div>
                )}
            </ConsoleShell>

            {deleting && (
                <ConfirmModal
                    open
                    onClose={() => setDeleting(null)}
                    title="Delete Custom Domain"
                    description={deleting.hostname}
                    action={`/dashboard/services/${deleting.serviceId}/domain`}
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        The Custom Domain and its TLS certificate are deleted. DNS records on your side are not removed,
                        so delete them too once they are unused.
                    </p>
                </ConfirmModal>
            )}
        </>
    );
}

function DnsRow({ type, name, value }: { type: string; name: string; value: string | null }) {
    return (
        <div className="grid grid-cols-[52px_1fr_auto] gap-2 text-kumo-subtle">
            <span className="text-kumo-subtle">{type}</span>
            <span className="truncate">{name}</span>
            <span className="text-kumo-default">{value ?? 'none yet'}</span>
        </div>
    );
}
