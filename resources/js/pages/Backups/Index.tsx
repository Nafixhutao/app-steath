import { Banner, Button } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';
import { Warning } from '@phosphor-icons/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { Card, CardTitle, Empty, inputClass, Modal } from '../../components/ui';

interface BackupSummary {
    id: string;
    targetType: string;
    targetName: string;
    projectName: string | null;
    status: string;
    storageProvider: string | null;
    sizeBytes: number;
    errorMessage: string | null;
    createdAt: string;
    expiresAt: string;
}

interface RestoreSummary {
    id: string;
    backupId: string | null;
    targetType: string;
    targetName: string;
    projectName: string | null;
    status: string;
    errorMessage: string | null;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
}

const statusLabel: Record<string, string> = {
    pending: 'Pending',
    running: 'Running',
    completed: 'Completed',
    failed: 'Failed',
};

const statusDot: Record<string, string> = {
    pending: 'bg-kumo-warning',
    running: 'bg-kumo-info',
    completed: 'bg-kumo-success',
    failed: 'bg-kumo-danger',
};

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatTime(value: string | null): string {
    if (!value) return 'none yet';
    return new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function BackupsIndex({
    user,
    organization,
    member,
    backups,
    storage_provider,
    restores,
    can_manage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    backups: BackupSummary[];
    storage_provider: string;
    restores: RestoreSummary[];
    can_manage: boolean;
}) {
    const [restoring, setRestoring] = useState<BackupSummary | null>(null);

    return (
        <>
            <Head title="Backup" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Backups and restore"
                description={`Automatic daily Backups for ${organization.name}`}
            >
                <div className="mb-5 grid gap-3 sm:grid-cols-3">
                    <Stat label="Backup saved" value={String(backups.length)} />
                    <Stat
                        label="Backup finished"
                        value={String(backups.filter((backup) => backup.status === 'completed').length)}
                    />
                    <Stat label="Restore history" value={String(restores.length)} />
                </div>

                {storage_provider === 'local' && (
                    <Banner
                        className="mb-5"
                        variant="alert"
                        icon={<Warning weight="fill" />}
                        description="Backups are stored on this server's disk. Configure S3 credentials so the copies are not lost with the VPS."
                    />
                )}

                <Card as="section" className="overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[720px] text-left">
                            <thead>
                                <tr className="border-b border-kumo-fill bg-kumo-base text-[11.5px] text-kumo-default">
                                    <th scope="col" className="px-5 py-2.5 font-semibold">
                                        Target
                                    </th>
                                    <th scope="col" className="px-5 py-2.5 font-semibold">
                                        Project
                                    </th>
                                    <th scope="col" className="px-5 py-2.5 font-semibold">
                                        Status
                                    </th>
                                    <th scope="col" className="px-5 py-2.5 font-semibold">
                                        Size
                                    </th>
                                    <th scope="col" className="px-5 py-2.5 font-semibold">
                                        Created
                                    </th>
                                    <th scope="col" className="px-5 py-2.5 font-semibold">
                                        Aksi
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {backups.length === 0 ? (
                                    <tr>
                                        <td colSpan={6}>
                                            <Empty
                                                title="No Backups yet"
                                                hint="The daily Backup is scheduled by the worker at 02:00 UTC."
                                                compact
                                            />
                                        </td>
                                    </tr>
                                ) : (
                                    backups.map((backup) => (
                                        <tr key={backup.id} className="border-b border-kumo-hairline last:border-b-0">
                                            <td className="px-5 py-3">
                                                <div className="min-w-0">
                                                    <p className="truncate text-[13px] text-kumo-strong">
                                                        {backup.targetName}
                                                    </p>
                                                    {backup.errorMessage && (
                                                        <p className="truncate text-[11.5px] text-kumo-danger">
                                                            {backup.errorMessage}
                                                        </p>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-5 py-3 text-[12px] text-kumo-subtle">
                                                <span className="block truncate">
                                                    {backup.projectName ?? 'Platform'}
                                                </span>
                                            </td>
                                            <td className="px-5 py-3">
                                                <span className="flex items-center gap-2 text-[12px] text-kumo-subtle">
                                                    <span
                                                        className={`size-1.5 rounded-full ${statusDot[backup.status] ?? 'bg-kumo-interact'}`}
                                                    />
                                                    {statusLabel[backup.status] ?? backup.status}
                                                </span>
                                            </td>
                                            <td className="px-5 py-3 text-[12px] text-kumo-subtle tabular-nums">
                                                {formatSize(backup.sizeBytes)}
                                            </td>
                                            <td className="px-5 py-3 text-[11.5px] whitespace-nowrap text-kumo-subtle">
                                                {formatTime(backup.createdAt)}
                                            </td>
                                            <td className="px-5 py-3">
                                                {can_manage &&
                                                backup.status === 'completed' &&
                                                backup.targetType !== 'platform' ? (
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <a
                                                            href={`/dashboard/backups/${backup.id}/download`}
                                                            className="inline-flex h-7 items-center rounded-md border border-kumo-line bg-kumo-base px-2.5 text-[12px] font-medium text-kumo-default no-underline transition hover:bg-kumo-fill"
                                                        >
                                                            Download
                                                        </a>
                                                        <Button
                                                            variant="secondary"
                                                            size="sm"
                                                            type="button"
                                                            onClick={() => setRestoring(backup)}
                                                        >
                                                            Pulihkan
                                                        </Button>
                                                    </div>
                                                ) : null}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </Card>

                <Card as="section" className="mt-6 overflow-hidden">
                    <div className="border-b border-kumo-line px-5 py-3">
                        <CardTitle>Restore history</CardTitle>
                    </div>
                    {restores.length === 0 ? (
                        <p className="px-5 py-8 text-center text-[12.5px] text-kumo-subtle">
                            No restore requests yet.
                        </p>
                    ) : (
                        restores.map((restore) => (
                            <div
                                key={restore.id}
                                className="grid grid-cols-[1fr_150px_130px_170px] items-center gap-3 border-b border-kumo-hairline px-5 py-3 last:border-b-0"
                            >
                                <span className="truncate text-[13px] text-kumo-strong">{restore.targetName}</span>
                                <span className="truncate text-[12px] text-kumo-subtle">
                                    {restore.projectName ?? 'Platform'}
                                </span>
                                <span className="flex items-center gap-2 text-[12px] text-kumo-subtle">
                                    <span
                                        className={`size-1.5 rounded-full ${statusDot[restore.status] ?? 'bg-kumo-interact'}`}
                                    />
                                    {statusLabel[restore.status] ?? restore.status}
                                </span>
                                <span className="text-[11.5px] text-kumo-subtle">{formatTime(restore.createdAt)}</span>
                            </div>
                        ))
                    )}
                </Card>
            </ConsoleShell>

            {restoring && (
                <Form
                    action={`/dashboard/backups/${restoring.id}/restore`}
                    method="post"
                    onSuccess={() => setRestoring(null)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setRestoring(null)}
                            title="Pulihkan Backup"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => setRestoring(null)}
                                    >
                                        Cancel
                                    </Button>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Restoring…' : 'Start restore'}
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-3">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Services using this target are stopped, the data is replaced, and then they are started again.
                                    Type <span className="font-mono text-kumo-default">{restoring.targetName}</span>{' '}
                                    to confirm.
                                </p>
                                <input
                                    name="confirmation"
                                    required
                                    placeholder={restoring.targetName}
                                    autoFocus
                                    aria-invalid={errors.confirmation ? true : undefined}
                                    aria-describedby={errors.confirmation ? 'restore-confirmation-error' : undefined}
                                    className={`${inputClass} w-full`}
                                />
                                {errors.confirmation && (
                                    <p id="restore-confirmation-error" className="text-[12px] text-kumo-danger">
                                        {errors.confirmation}
                                    </p>
                                )}
                            </div>
                        </Modal>
                    )}
                </Form>
            )}
        </>
    );
}

function Stat({ label, value }: { label: string; value: string }) {
    return (
        <Card className="px-4 py-3">
            <p className="text-[11.5px] text-kumo-subtle">{label}</p>
            <p className="mt-1 text-[20px] font-semibold text-kumo-strong tabular-nums">{value}</p>
        </Card>
    );
}
