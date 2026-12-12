import { Banner, Button } from '@cloudflare/kumo';
import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { Card, ConfirmModal, Dot, SectionLabel, statusLabel } from '../../components/ui';
import LogStream from '../../components/log-stream';

interface ServiceSummary {
    id: string;
    name: string;
}

interface ProjectSummary {
    id: string;
    name: string;
}

interface DeploymentSummary {
    id: string;
    serviceId: string;
    status: string;
    commitSha: string | null;
    imageRef: string | null;
    errorMessage: string | null;
    createdBy: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    createdAt: string;
}

function formatTime(value: string | null) {
    if (!value) return 'none yet';
    return new Date(value).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function duration(deployment: DeploymentSummary) {
    if (!deployment.startedAt || !deployment.finishedAt) return 'none yet';
    const ms = new Date(deployment.finishedAt).getTime() - new Date(deployment.startedAt).getTime();
    if (ms < 1000) return `${Math.max(0, ms)} ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
    return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export default function DeploymentShow({
    user,
    organization,
    member,
    service,
    project,
    deployment,
    can_manage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    service: ServiceSummary;
    project: ProjectSummary;
    deployment: DeploymentSummary;
    can_manage: boolean;
}) {
    const isActive =
        deployment.status === 'queued' || deployment.status === 'building' || deployment.status === 'deploying';
    const [rollbackOpen, setRollbackOpen] = useState(false);

    return (
        <>
            <Head title={`Deployment ${deployment.id.slice(0, 8)}`} />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title={`Deployment ${deployment.id.slice(0, 8)}`}
                description={`${project.name} / ${service.name}`}
                actions={
                    <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-2 rounded-full border border-kumo-line bg-kumo-base px-3 py-1.5 text-[12px] text-kumo-default">
                            <Dot status={deployment.status} />
                            {statusLabel(deployment.status)}
                        </span>
                        {can_manage && (deployment.status === 'queued' || deployment.status === 'building') && (
                            <Form
                                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/cancel`}
                                method="post"
                            >
                                {({ processing }) => (
                                    <Button
                                        variant="secondary-destructive"
                                        size="sm"
                                        type="submit"
                                        disabled={processing}
                                    >
                                        Cancel
                                    </Button>
                                )}
                            </Form>
                        )}
                        {can_manage && !isActive && (
                            <Form
                                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/redeploy`}
                                method="post"
                            >
                                {({ processing }) => (
                                    <Button variant="secondary" size="sm" type="submit" disabled={processing}>
                                        Redeploy
                                    </Button>
                                )}
                            </Form>
                        )}
                        {can_manage && !isActive && deployment.imageRef && (
                            <Button variant="secondary" type="button" onClick={() => setRollbackOpen(true)}>
                                Rollback
                            </Button>
                        )}
                    </div>
                }
            >
                <div className="mb-5 flex items-center gap-2 text-[12px] text-kumo-subtle">
                    <Link href="/dashboard/projects" className="no-underline hover:text-kumo-default">
                        Project
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/projects/${project.id}`} className="no-underline hover:text-kumo-default">
                        {project.name}
                    </Link>
                    <span>/</span>
                    <Link href={`/dashboard/services/${service.id}`} className="no-underline hover:text-kumo-default">
                        {service.name}
                    </Link>
                    <span>/</span>
                    <span className="text-kumo-default">Deployment</span>
                </div>

                {deployment.errorMessage && (
                    <Banner className="mb-4" variant="error" description={deployment.errorMessage} />
                )}

                <Card as="section" padding="lg">
                    <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-3 text-[12.5px]">
                        <dt className="text-kumo-subtle">Status</dt>
                        <dd className="text-kumo-default">{statusLabel(deployment.status)}</dd>
                        <dt className="text-kumo-subtle">Commit</dt>
                        <dd className="font-mono text-kumo-default">{deployment.commitSha ?? 'none yet'}</dd>
                        <dt className="text-kumo-subtle">Image</dt>
                        <dd className="font-mono text-[11.5px] break-all text-kumo-subtle">
                            {deployment.imageRef ?? 'none yet'}
                        </dd>
                        <dt className="text-kumo-subtle">Created</dt>
                        <dd className="text-kumo-default">{formatTime(deployment.createdAt)}</dd>
                        <dt className="text-kumo-subtle">Started</dt>
                        <dd className="text-kumo-default">{formatTime(deployment.startedAt)}</dd>
                        <dt className="text-kumo-subtle">Finished</dt>
                        <dd className="text-kumo-default">{formatTime(deployment.finishedAt)}</dd>
                        <dt className="text-kumo-subtle">Durasi</dt>
                        <dd className="text-kumo-default tabular-nums">{duration(deployment)}</dd>
                    </dl>
                </Card>

                <section className="mt-4">
                    <div className="mb-3">
                        <SectionLabel>Build log</SectionLabel>
                        <p className="mt-1 text-[12px] text-kumo-subtle">
                            Replayed from the start, then continues while the build runs.
                        </p>
                    </div>
                    <LogStream
                        url={`/dashboard/services/${service.id}/deployments/${deployment.id}/logs`}
                        event="build"
                        live={isActive}
                        empty="This Build has no logs, for example because it was created by a rollback."
                        height="h-[360px]"
                    />
                </section>
            </ConsoleShell>

            <ConfirmModal
                open={rollbackOpen}
                onClose={() => setRollbackOpen(false)}
                title="Rollback Deployment"
                action={`/dashboard/services/${service.id}/deployments/${deployment.id}/rollback`}
                method="post"
                confirmLabel="Rollback"
                tone="primary"
            >
                <p className="text-[12.5px] text-kumo-subtle">
                    This Deployment's image runs again without a rebuild. The active Deployment that is currently
                    running will be replaced.
                </p>
            </ConfirmModal>
        </>
    );
}
