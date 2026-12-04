import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';

interface ProjectSummary {
    id: string;
    name: string;
    slug: string;
    serviceCount: number;
    databaseCount: number;
    databaseEngine: string | null;
    status: 'empty' | 'active';
}

interface DatabaseSummary {
    id: string;
    projectId: string;
    projectName: string;
    engine: string;
    version: string;
    databaseName: string;
    username: string;
    storageLimitMb: number;
    status: string;
    healthy: boolean;
    usageMb: number | null;
    overQuota: boolean;
    connectionString: string | null;
    phpMyAdmin: { enabled: boolean; hostname: string | null };
    createdAt: string;
    updatedAt: string;
}

interface ProjectDatabase {
    database: DatabaseSummary | null;
    needsRedeploy: boolean;
}

interface BucketSummary {
    id: string;
    projectId: string;
    name: string;
    objectName: string;
    public: boolean;
    status: string;
    quotaMb: number;
    usageMb: number | null;
    healthy: boolean;
    endpoint: string;
    accessKey: string;
    createdAt: string;
    updatedAt: string;
}

interface ProjectStorage {
    buckets: BucketSummary[];
    endpoint: string;
}

interface ServiceSummary {
    id: string;
    name: string;
    slug: string;
    repoUrl: string;
    branch: string;
    status: string;
    platformHostname: string;
    url: string;
    containerPort: number;
    cpuLimit: number;
    memoryLimitMb: number;
    autoDeploy: boolean;
    needsRedeploy: boolean;
}

const statusLabel: Record<string, string> = {
    not_deployed: 'Belum di-deploy',
    deploying: 'Deploying',
    running: 'Berjalan',
    stopped: 'Berhenti',
    failed: 'Gagal',
    suspended: 'Ditangguhkan',
};

const statusDot: Record<string, string> = {
    running: 'bg-emerald-400',
    deploying: 'bg-amber-400',
    failed: 'bg-red-400',
    suspended: 'bg-orange-400',
    stopped: 'bg-zinc-500',
    not_deployed: 'bg-zinc-600',
};

export default function ProjectShow({
    user,
    organization,
    member,
    project,
    services,
    database,
    storage,
    can_manage,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    project: ProjectSummary;
    services: ServiceSummary[];
    database: ProjectDatabase;
    storage: ProjectStorage;
    can_manage: boolean;
}) {
    const [serviceModal, setServiceModal] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [databaseDeleteOpen, setDatabaseDeleteOpen] = useState(false);
    const [bucketDelete, setBucketDelete] = useState<BucketSummary | null>(null);
    const [bucketSecrets, setBucketSecrets] = useState<Record<string, { accessKey: string; secretKey: string }>>({});
    const [renaming, setRenaming] = useState(false);

    async function revealBucket(bucket: BucketSummary) {
        const response = await fetch(`/dashboard/projects/${project.id}/storage/${bucket.id}/secret`, {
            headers: { Accept: 'application/json' },
        });
        if (!response.ok) return;
        const secret = (await response.json()) as { accessKey: string; secretKey: string };
        setBucketSecrets((current) => ({ ...current, [bucket.id]: secret }));
    }

    return (
        <>
            <Head title={project.name} />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title={project.name}
                description={`${project.slug} · ${project.serviceCount} Service · ${
                    project.databaseCount > 0
                        ? project.databaseEngine === 'mysql'
                            ? 'MySQL 8'
                            : 'PostgreSQL 16'
                        : 'Tanpa Database'
                }`}
                actions={
                    can_manage ? (
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setRenaming((open) => !open)}
                                className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-300 transition hover:border-white/20 hover:text-white"
                            >
                                Ganti nama
                            </button>
                            <button
                                type="button"
                                onClick={() => setServiceModal(true)}
                                className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] transition hover:bg-[#f9a45c]"
                            >
                                + Service baru
                            </button>
                        </div>
                    ) : undefined
                }
            >
                <div className="mb-4 flex items-center gap-2 text-[12px] text-zinc-500">
                    <Link href="/dashboard/projects" className="no-underline hover:text-zinc-300">
                        Project
                    </Link>
                    <span>/</span>
                    <span className="text-zinc-300">{project.name}</span>
                </div>

                {renaming && can_manage && (
                    <section className="mb-4 rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <h2 className="text-[13px] font-semibold text-zinc-300">Ganti nama Project</h2>
                        <Form
                            action={`/dashboard/projects/${project.id}`}
                            method="patch"
                            onSuccess={() => setRenaming(false)}
                            className="mt-3 flex flex-wrap items-end gap-3"
                        >
                            {({ errors, processing }) => (
                                <>
                                    <label className="block">
                                        <span className="mb-1 block text-[11.5px] text-zinc-500">Nama</span>
                                        <input
                                            name="name"
                                            defaultValue={project.name}
                                            required
                                            maxLength={80}
                                            className="h-[34px] w-[240px] rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] outline-none focus:border-[#f6821f]"
                                        />
                                        {errors.name && (
                                            <span className="mt-1 block text-[11.5px] text-red-400">{errors.name}</span>
                                        )}
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-[11.5px] text-zinc-500">Slug</span>
                                        <input
                                            name="slug"
                                            defaultValue={project.slug}
                                            maxLength={40}
                                            className="h-[34px] w-[200px] rounded-md border border-white/10 bg-black/40 px-2.5 font-mono text-[13px] outline-none focus:border-[#f6821f]"
                                        />
                                        {errors.slug && (
                                            <span className="mt-1 block text-[11.5px] text-red-400">{errors.slug}</span>
                                        )}
                                    </label>
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="h-[34px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                    >
                                        Simpan
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRenaming(false)}
                                        className="h-[34px] rounded-md border border-white/10 px-3 text-[12.5px] text-zinc-400"
                                    >
                                        Batal
                                    </button>
                                </>
                            )}
                        </Form>
                    </section>
                )}

                <section>
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Service</h2>
                        <span className="text-[12px] text-zinc-500">{services.length} / 2 Service</span>
                    </div>

                    {services.length === 0 ? (
                        <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-white/[0.02] px-6 py-12 text-center">
                            <h3 className="text-[15px] font-medium">Belum ada Service</h3>
                            <p className="mt-1 max-w-md text-[12.5px] text-zinc-500">
                                Service dibangun dari repository Git dan di-deploy sebagai container.
                            </p>
                            {can_manage && (
                                <button
                                    type="button"
                                    onClick={() => setServiceModal(true)}
                                    className="mt-4 rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d]"
                                >
                                    + Service baru
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                            {services.map((service) => (
                                <Link
                                    key={service.id}
                                    href={`/dashboard/services/${service.id}`}
                                    className="flex items-center gap-4 border-b border-white/5 px-4 py-3 no-underline transition last:border-b-0 hover:bg-white/[0.03]"
                                >
                                    <span
                                        className={`size-2 shrink-0 rounded-full ${statusDot[service.status] ?? 'bg-zinc-600'}`}
                                    />
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] font-medium text-zinc-100">{service.name}</p>
                                        <p className="truncate font-mono text-[11.5px] text-zinc-500">
                                            {service.repoUrl.replace(/^https:\/\//, '')} @ {service.branch}
                                        </p>
                                    </div>
                                    <span className="hidden text-[12px] text-zinc-500 sm:block">
                                        {statusLabel[service.status] ?? service.status}
                                    </span>
                                    <span className="hidden text-[12px] text-zinc-500 tabular-nums md:block">
                                        {service.cpuLimit} CPU · {service.memoryLimitMb} MB
                                    </span>
                                </Link>
                            ))}
                        </div>
                    )}
                </section>

                <section className="mt-8">
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">Database</h2>
                        <span className="text-[12px] text-zinc-500">1 / 1 Database</span>
                    </div>

                    {database.database === null ? (
                        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                            <h3 className="text-[14px] font-medium">Belum ada Database</h3>
                            <p className="mt-1 max-w-lg text-[12.5px] text-zinc-500">
                                Database platform berjalan di network Project yang sama dan diakses Service lewat alias{' '}
                                <span className="font-mono text-zinc-300">db</span>.
                            </p>
                            {can_manage ? (
                                <Form
                                    action={`/dashboard/projects/${project.id}/database`}
                                    method="post"
                                    className="mt-4 flex flex-wrap items-end gap-3"
                                >
                                    {({ errors, processing }) => (
                                        <>
                                            <Field label="Engine" error={errors.engine}>
                                                <select name="engine" defaultValue="postgres" className={inputClass}>
                                                    <option value="postgres">PostgreSQL 16</option>
                                                    <option value="mysql">MySQL 8</option>
                                                </select>
                                            </Field>
                                            <Field label="Batas penyimpanan (MB)" error={errors.storage_limit_mb}>
                                                <input
                                                    name="storage_limit_mb"
                                                    type="number"
                                                    min={1}
                                                    max={1024}
                                                    defaultValue={1024}
                                                    className={inputClass}
                                                />
                                            </Field>
                                            <button
                                                type="submit"
                                                disabled={processing}
                                                className="h-[36px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                            >
                                                {processing ? 'Menyiapkan…' : 'Buat Database'}
                                            </button>
                                        </>
                                    )}
                                </Form>
                            ) : (
                                <p className="mt-3 text-[12px] text-zinc-500">
                                    Hanya owner atau admin yang bisa membuat Database.
                                </p>
                            )}
                        </div>
                    ) : (
                        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-3">
                                    <span
                                        className={`size-2 rounded-full ${
                                            database.database.status === 'running'
                                                ? 'bg-emerald-400'
                                                : database.database.status === 'provisioning'
                                                  ? 'bg-amber-400'
                                                  : 'bg-zinc-500'
                                        }`}
                                    />
                                    <div>
                                        <p className="text-[13px] font-medium text-zinc-100">
                                            {database.database.engine === 'mysql' ? 'MySQL' : 'PostgreSQL'}{' '}
                                            {database.database.version}
                                        </p>
                                        <p className="font-mono text-[11.5px] text-zinc-500">
                                            {database.database.databaseName} · {database.database.username}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-[12px] text-zinc-500">
                                        {database.database.usageMb === null
                                            ? 'Usage tidak tersedia'
                                            : `${database.database.usageMb} MB / ${database.database.storageLimitMb} MB`}
                                    </span>
                                    {can_manage && (
                                        <>
                                            {database.database.phpMyAdmin.enabled && (
                                                <a
                                                    href={`/dashboard/projects/${project.id}/database/phpmyadmin`}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 no-underline transition hover:border-white/20 hover:text-white"
                                                >
                                                    phpMyAdmin
                                                </a>
                                            )}
                                            <Form
                                                action={`/dashboard/projects/${project.id}/database/rotate`}
                                                method="post"
                                            >
                                                {({ processing }) => (
                                                    <button
                                                        type="submit"
                                                        disabled={processing}
                                                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200 disabled:opacity-50"
                                                    >
                                                        Rotate
                                                    </button>
                                                )}
                                            </Form>
                                            <button
                                                type="button"
                                                onClick={() => setDatabaseDeleteOpen(true)}
                                                className="rounded-md border border-red-500/30 px-3 py-1.5 text-[12px] text-red-300 transition hover:bg-red-500/10"
                                            >
                                                Hapus
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>

                            {database.needsRedeploy && (
                                <p className="mt-3 rounded-md border border-amber-500/20 bg-amber-500/[0.06] px-3 py-2 text-[12px] text-amber-200">
                                    Kredensial Database berubah. Deploy ulang Service agar DATABASE_URL baru dipakai.
                                </p>
                            )}

                            {can_manage && database.database.connectionString && (
                                <div className="mt-4">
                                    <p className="mb-1 text-[11.5px] text-zinc-500">Connection string</p>
                                    <code className="block overflow-x-auto rounded-md border border-white/10 bg-black/40 px-3 py-2 font-mono text-[11.5px] whitespace-nowrap text-zinc-300">
                                        {database.database.connectionString}
                                    </code>
                                </div>
                            )}
                        </div>
                    )}
                </section>

                <section className="mt-8">
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-[13px] font-semibold tracking-wide text-zinc-300 uppercase">
                            Object Storage
                        </h2>
                        <span className="text-[12px] text-zinc-500">{storage.buckets.length} / 3 Bucket</span>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
                        <p className="text-[12.5px] text-zinc-500">
                            Endpoint S3: <span className="font-mono text-zinc-300">{storage.endpoint}</span>
                        </p>

                        {can_manage && (
                            <Form
                                action={`/dashboard/projects/${project.id}/storage`}
                                method="post"
                                className="mt-4 flex flex-wrap items-end gap-3"
                            >
                                {({ errors, processing }) => (
                                    <>
                                        <Field label="Nama Bucket" error={errors.name}>
                                            <input
                                                name="name"
                                                required
                                                minLength={3}
                                                maxLength={63}
                                                placeholder="assets"
                                                className={inputClass}
                                            />
                                        </Field>
                                        <Field label="Kuota (MB)" error={errors.quota_mb}>
                                            <input
                                                name="quota_mb"
                                                type="number"
                                                min={1}
                                                max={1024}
                                                defaultValue={1024}
                                                className={inputClass}
                                            />
                                        </Field>
                                        <label className="flex h-[36px] items-center gap-2 text-[12.5px] text-zinc-400">
                                            <input name="public" type="checkbox" className="accent-[#f6821f]" />
                                            Publik
                                        </label>
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="h-[36px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                        >
                                            {processing ? 'Menyiapkan…' : 'Buat Bucket'}
                                        </button>
                                    </>
                                )}
                            </Form>
                        )}

                        {storage.buckets.length > 0 && (
                            <div className="mt-4 divide-y divide-white/5 overflow-hidden rounded-md border border-white/10">
                                {storage.buckets.map((bucket) => {
                                    const secret = bucketSecrets[bucket.id];
                                    return (
                                        <div key={bucket.id} className="px-4 py-3">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={`size-1.5 rounded-full ${
                                                            bucket.status === 'ready'
                                                                ? 'bg-emerald-400'
                                                                : bucket.status === 'provisioning'
                                                                  ? 'bg-amber-400'
                                                                  : 'bg-red-400'
                                                        }`}
                                                    />
                                                    <span className="font-mono text-[13px] text-zinc-100">
                                                        {bucket.name}
                                                    </span>
                                                    <span className="text-[11.5px] text-zinc-500">
                                                        {bucket.public ? 'Publik' : 'Privat'} · {bucket.status} ·{' '}
                                                        {bucket.usageMb === null
                                                            ? `${bucket.quotaMb} MB`
                                                            : `${bucket.usageMb} / ${bucket.quotaMb} MB`}
                                                    </span>
                                                </div>
                                                {can_manage && (
                                                    <div className="flex items-center gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => void revealBucket(bucket)}
                                                            className="rounded-md border border-white/10 px-2.5 py-1 text-[11.5px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200"
                                                        >
                                                            {secret ? 'Sembunyikan' : 'Reveal'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setBucketDelete(bucket)}
                                                            className="rounded-md border border-red-500/30 px-2.5 py-1 text-[11.5px] text-red-300 transition hover:bg-red-500/10"
                                                        >
                                                            Hapus
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                            {secret && (
                                                <div className="mt-2 grid gap-1 rounded-md border border-white/10 bg-black/40 p-2 font-mono text-[11.5px]">
                                                    <span className="text-zinc-400">
                                                        Access Key:{' '}
                                                        <span className="text-zinc-200">{secret.accessKey}</span>
                                                    </span>
                                                    <span className="text-zinc-400">
                                                        Secret Key:{' '}
                                                        <span className="text-zinc-200">{secret.secretKey}</span>
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </section>

                {can_manage && (
                    <section className="mt-8 rounded-xl border border-red-500/20 bg-red-500/[0.03] p-5">
                        <h2 className="text-[13px] font-semibold text-red-300">Area berbahaya</h2>
                        <p className="mt-1 text-[12.5px] text-zinc-500">
                            Menghapus Project menghapus semua Service dan Database di dalamnya.
                        </p>
                        <button
                            type="button"
                            onClick={() => setDeleteOpen(true)}
                            className="mt-3 rounded-md border border-red-500/30 px-3 py-1.5 text-[12.5px] text-red-300 transition hover:bg-red-500/10"
                        >
                            Hapus Project
                        </button>
                    </section>
                )}
            </ConsoleShell>

            {bucketDelete && (
                <Modal onClose={() => setBucketDelete(null)} title="Hapus Bucket">
                    <Form
                        action={`/dashboard/projects/${project.id}/storage/${bucketDelete.id}`}
                        method="delete"
                        onSuccess={() => setBucketDelete(null)}
                    >
                        {({ errors, processing }) => (
                            <>
                                <div className="space-y-3 px-5 py-5">
                                    <p className="text-[12.5px] text-zinc-400">
                                        Semua objek di Bucket ikut terhapus. Ketik{' '}
                                        <span className="font-mono text-zinc-200">{bucketDelete.name}</span> untuk
                                        konfirmasi.
                                    </p>
                                    <input
                                        name="confirmation"
                                        required
                                        placeholder={bucketDelete.name}
                                        autoFocus
                                        className={inputClass}
                                    />
                                    {errors.confirmation && (
                                        <p className="text-[12px] text-red-400">{errors.confirmation}</p>
                                    )}
                                </div>
                                <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
                                    <button
                                        type="button"
                                        onClick={() => setBucketDelete(null)}
                                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-md bg-red-500/90 px-3.5 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-50"
                                    >
                                        Hapus Bucket
                                    </button>
                                </div>
                            </>
                        )}
                    </Form>
                </Modal>
            )}

            {databaseDeleteOpen && database.database && (
                <Modal onClose={() => setDatabaseDeleteOpen(false)} title="Hapus Database">
                    <Form
                        action={`/dashboard/projects/${project.id}/database`}
                        method="delete"
                        onSuccess={() => setDatabaseDeleteOpen(false)}
                    >
                        {({ errors, processing }) => (
                            <>
                                <div className="space-y-3 px-5 py-5">
                                    <p className="text-[12.5px] text-zinc-400">
                                        Menghapus Database ikut menghapus seluruh datanya. Ketik{' '}
                                        <span className="font-mono text-zinc-200">{project.name}</span> untuk
                                        konfirmasi.
                                    </p>
                                    <input
                                        name="confirmation"
                                        required
                                        placeholder={project.name}
                                        autoFocus
                                        className={inputClass}
                                    />
                                    {errors.confirmation && (
                                        <p className="text-[12px] text-red-400">{errors.confirmation}</p>
                                    )}
                                </div>
                                <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
                                    <button
                                        type="button"
                                        onClick={() => setDatabaseDeleteOpen(false)}
                                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-md bg-red-500/90 px-3.5 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-50"
                                    >
                                        Hapus Database
                                    </button>
                                </div>
                            </>
                        )}
                    </Form>
                </Modal>
            )}

            {serviceModal && (
                <Modal onClose={() => setServiceModal(false)} title="Service baru">
                    <Form
                        action={`/dashboard/projects/${project.id}/services`}
                        method="post"
                        onSuccess={() => setServiceModal(false)}
                    >
                        {({ errors, processing }) => (
                            <>
                                <div className="space-y-4 px-5 py-5">
                                    <p className="text-[12.5px] text-zinc-500">
                                        Service dibangun dari branch repository. Deploy pertama dijalankan dari halaman
                                        Service.
                                    </p>
                                    <Field label="Nama Service" error={errors.name}>
                                        <input
                                            name="name"
                                            required
                                            maxLength={80}
                                            placeholder="api"
                                            autoFocus
                                            className={inputClass}
                                        />
                                    </Field>
                                    <Field label="URL repository" error={errors.repo_url}>
                                        <input
                                            name="repo_url"
                                            required
                                            placeholder="https://github.com/owner/repo"
                                            className={inputClass}
                                        />
                                    </Field>
                                    <div className="grid grid-cols-2 gap-3">
                                        <Field label="Branch" error={errors.branch}>
                                            <input name="branch" placeholder="main" className={inputClass} />
                                        </Field>
                                        <Field label="Port container" error={errors.container_port}>
                                            <input
                                                name="container_port"
                                                type="number"
                                                min={1}
                                                max={65535}
                                                placeholder="3000"
                                                className={inputClass}
                                            />
                                        </Field>
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <Field label="Path Dockerfile" error={errors.dockerfile_path}>
                                            <input
                                                name="dockerfile_path"
                                                placeholder="Dockerfile"
                                                className={inputClass}
                                            />
                                        </Field>
                                        <Field label="Health path" error={errors.health_path}>
                                            <input name="health_path" placeholder="/health" className={inputClass} />
                                        </Field>
                                    </div>
                                </div>
                                <ModalFooter
                                    processing={processing}
                                    onCancel={() => setServiceModal(false)}
                                    submit="Buat Service"
                                />
                            </>
                        )}
                    </Form>
                </Modal>
            )}

            {deleteOpen && (
                <Modal onClose={() => setDeleteOpen(false)} title="Hapus Project">
                    <Form
                        action={`/dashboard/projects/${project.id}`}
                        method="delete"
                        onSuccess={() => setDeleteOpen(false)}
                    >
                        {({ errors, processing }) => (
                            <>
                                <div className="space-y-3 px-5 py-5">
                                    <p className="text-[12.5px] text-zinc-400">
                                        Tindakan ini tidak bisa dibatalkan. Ketik{' '}
                                        <span className="font-mono text-zinc-200">{project.name}</span> untuk
                                        konfirmasi.
                                    </p>
                                    <input
                                        name="confirmation"
                                        required
                                        placeholder={project.name}
                                        autoFocus
                                        className={inputClass}
                                    />
                                    {errors.confirmation && (
                                        <p className="text-[12px] text-red-400">{errors.confirmation}</p>
                                    )}
                                </div>
                                <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
                                    <button
                                        type="button"
                                        onClick={() => setDeleteOpen(false)}
                                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-md bg-red-500/90 px-3.5 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-50"
                                    >
                                        Hapus Project
                                    </button>
                                </div>
                            </>
                        )}
                    </Form>
                </Modal>
            )}
        </>
    );
}

const inputClass =
    'h-[36px] w-full rounded-md border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]';

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
    return (
        <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-zinc-300">{label}</span>
            {children}
            {error && <span className="mt-1 block text-[11.5px] text-red-400">{error}</span>}
        </label>
    );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
    return (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16">
            <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#101214] shadow-2xl">
                <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                    <h2 className="text-[14px] font-semibold">{title}</h2>
                    <button
                        type="button"
                        onClick={onClose}
                        className="text-zinc-500 transition hover:text-zinc-200"
                        aria-label="Tutup"
                    >
                        ✕
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
}

function ModalFooter({ processing, onCancel, submit }: { processing: boolean; onCancel: () => void; submit: string }) {
    return (
        <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
            <button
                type="button"
                onClick={onCancel}
                disabled={processing}
                className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400"
            >
                Batal
            </button>
            <button
                type="submit"
                disabled={processing}
                className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
            >
                {processing ? 'Menyimpan…' : submit}
            </button>
        </div>
    );
}
