import { Form, Head } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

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
    pending: 'Menunggu',
    running: 'Berjalan',
    completed: 'Selesai',
    failed: 'Gagal',
};

const statusDot: Record<string, string> = {
    pending: 'bg-amber-400',
    running: 'bg-sky-400',
    completed: 'bg-emerald-400',
    failed: 'bg-red-400',
};

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatTime(value: string | null): string {
    if (!value) return '—';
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
                title="Backup dan pemulihan"
                description={`Backup harian otomatis untuk ${organization.name}`}
            >
                <div className="mb-5 grid gap-3 sm:grid-cols-3">
                    <Stat label="Backup tersimpan" value={String(backups.length)} />
                    <Stat
                        label="Backup selesai"
                        value={String(backups.filter((backup) => backup.status === 'completed').length)}
                    />
                    <Stat label="Riwayat pemulihan" value={String(restores.length)} />
                </div>

                {storage_provider === 'local' && (
                    <p className="mb-5 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-4 py-3 text-[12.5px] text-amber-200">
                        Backup disimpan di disk server ini. Atur kredensial S3 agar salinan tidak hilang bersama VPS.
                    </p>
                )}

                <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    <div className="grid grid-cols-[1fr_150px_130px_110px_170px_90px] gap-3 border-b border-white/10 px-5 py-2.5 text-[11.5px] text-zinc-500">
                        <span>Target</span>
                        <span>Project</span>
                        <span>Status</span>
                        <span>Ukuran</span>
                        <span>Dibuat</span>
                    </div>
                    {backups.length === 0 ? (
                        <p className="px-5 py-10 text-center text-[12.5px] text-zinc-500">
                            Belum ada Backup. Backup harian dijadwalkan worker pada 02.00 UTC.
                        </p>
                    ) : (
                        backups.map((backup) => (
                            <div
                                key={backup.id}
                                className="grid grid-cols-[1fr_150px_130px_110px_170px_90px] items-center gap-3 border-b border-white/5 px-5 py-3 last:border-b-0"
                            >
                                <div className="min-w-0">
                                    <p className="truncate text-[13px] text-zinc-100">{backup.targetName}</p>
                                    {backup.errorMessage && (
                                        <p className="truncate text-[11.5px] text-red-300">{backup.errorMessage}</p>
                                    )}
                                </div>
                                <span className="truncate text-[12px] text-zinc-400">
                                    {backup.projectName ?? 'Platform'}
                                </span>
                                <span className="flex items-center gap-2 text-[12px] text-zinc-400">
                                    <span
                                        className={`size-1.5 rounded-full ${statusDot[backup.status] ?? 'bg-zinc-600'}`}
                                    />
                                    {statusLabel[backup.status] ?? backup.status}
                                </span>
                                <span className="text-[12px] text-zinc-500 tabular-nums">
                                    {formatSize(backup.sizeBytes)}
                                </span>
                                <span className="text-[11.5px] text-zinc-500">{formatTime(backup.createdAt)}</span>
                                {can_manage && backup.status === 'completed' && backup.targetType !== 'platform' && (
                                    <button
                                        type="button"
                                        onClick={() => setRestoring(backup)}
                                        className="justify-self-start rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-300 transition hover:border-white/20 hover:text-white"
                                    >
                                        Pulihkan
                                    </button>
                                )}
                            </div>
                        ))
                    )}
                </section>

                <section className="mt-6 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                    <div className="border-b border-white/10 px-5 py-3">
                        <h2 className="text-[13px] font-semibold text-zinc-300">Riwayat pemulihan</h2>
                    </div>
                    {restores.length === 0 ? (
                        <p className="px-5 py-8 text-center text-[12.5px] text-zinc-500">
                            Belum ada permintaan pemulihan.
                        </p>
                    ) : (
                        restores.map((restore) => (
                            <div
                                key={restore.id}
                                className="grid grid-cols-[1fr_150px_130px_170px] items-center gap-3 border-b border-white/5 px-5 py-3 last:border-b-0"
                            >
                                <span className="truncate text-[13px] text-zinc-100">{restore.targetName}</span>
                                <span className="truncate text-[12px] text-zinc-400">
                                    {restore.projectName ?? 'Platform'}
                                </span>
                                <span className="flex items-center gap-2 text-[12px] text-zinc-400">
                                    <span
                                        className={`size-1.5 rounded-full ${statusDot[restore.status] ?? 'bg-zinc-600'}`}
                                    />
                                    {statusLabel[restore.status] ?? restore.status}
                                </span>
                                <span className="text-[11.5px] text-zinc-500">{formatTime(restore.createdAt)}</span>
                            </div>
                        ))
                    )}
                </section>
            </ConsoleShell>

            {restoring && (
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16">
                    <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#101214] shadow-2xl">
                        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                            <h2 className="text-[14px] font-semibold">Pulihkan Backup</h2>
                            <button
                                type="button"
                                onClick={() => setRestoring(null)}
                                className="text-zinc-500 transition hover:text-zinc-200"
                                aria-label="Tutup"
                            >
                                ✕
                            </button>
                        </div>
                        <Form
                            action={`/dashboard/backups/${restoring.id}/restore`}
                            method="post"
                            onSuccess={() => setRestoring(null)}
                        >
                            {({ errors, processing }) => (
                                <>
                                    <div className="space-y-3 px-5 py-5">
                                        <p className="text-[12.5px] text-zinc-400">
                                            Service yang memakai target ini akan dihentikan, data diganti, lalu
                                            dinyalakan lagi. Ketik{' '}
                                            <span className="font-mono text-zinc-200">{restoring.targetName}</span>{' '}
                                            untuk konfirmasi.
                                        </p>
                                        <input
                                            name="confirmation"
                                            required
                                            placeholder={restoring.targetName}
                                            autoFocus
                                            className="h-[36px] w-full rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]"
                                        />
                                        {errors.confirmation && (
                                            <p className="text-[12px] text-red-400">{errors.confirmation}</p>
                                        )}
                                    </div>
                                    <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
                                        <button
                                            type="button"
                                            onClick={() => setRestoring(null)}
                                            className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400"
                                        >
                                            Batal
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="rounded-md bg-amber-500 px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                        >
                                            {processing ? 'Memulihkan…' : 'Mulai pemulihan'}
                                        </button>
                                    </div>
                                </>
                            )}
                        </Form>
                    </div>
                </div>
            )}
        </>
    );
}

function Stat({ label, value }: { label: string; value: string }) {
    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3">
            <p className="text-[11.5px] text-zinc-500">{label}</p>
            <p className="mt-1 text-[20px] font-semibold text-zinc-100 tabular-nums">{value}</p>
        </div>
    );
}
