import { Banner, Button, LinkButton } from '@cloudflare/kumo';
import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { ConfirmModal, Dot, Field, Modal, inputClass, statusLabel } from '../../components/ui';
import { useToast } from '../../components/toast';
import { Plus } from '@phosphor-icons/react';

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

function serviceStatusLabel(status: string): string {
    return status === 'not_deployed' ? 'Belum di-deploy' : statusLabel(status);
}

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
    const [rotateOpen, setRotateOpen] = useState(false);
    const [bucketDelete, setBucketDelete] = useState<BucketSummary | null>(null);
    const [bucketSecrets, setBucketSecrets] = useState<Record<string, { accessKey: string; secretKey: string }>>({});
    const [renaming, setRenaming] = useState(false);
    const toast = useToast();

    async function revealBucket(bucket: BucketSummary) {
        if (bucketSecrets[bucket.id]) {
            setBucketSecrets((current) => {
                const next = { ...current };
                delete next[bucket.id];
                return next;
            });
            return;
        }
        try {
            const response = await fetch(`/dashboard/projects/${project.id}/storage/${bucket.id}/secret`, {
                headers: { Accept: 'application/json' },
            });
            if (!response.ok) {
                toast('Kredensial Bucket gagal dimuat. Coba lagi.', 'error');
                return;
            }
            const secret = (await response.json()) as { accessKey: string; secretKey: string };
            setBucketSecrets((current) => ({ ...current, [bucket.id]: secret }));
        } catch {
            toast('Kredensial Bucket gagal dimuat. Periksa koneksi.', 'error');
        }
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
                            <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                onClick={() => setRenaming((open) => !open)}
                            >
                                Ganti nama
                            </Button>
                            <Button variant="primary" type="button" onClick={() => setServiceModal(true)} icon={Plus}>
                                Service baru
                            </Button>
                        </div>
                    ) : undefined
                }
            >
                <div className="mb-4 flex items-center gap-2 text-[12px] text-kumo-subtle">
                    <Link href="/dashboard/projects" className="no-underline hover:text-kumo-default">
                        Project
                    </Link>
                    <span>/</span>
                    <span className="text-kumo-default">{project.name}</span>
                </div>

                {renaming && can_manage && (
                    <section className="mb-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <h2 className="text-[13px] font-semibold text-kumo-default">Ganti nama Project</h2>
                        <Form
                            action={`/dashboard/projects/${project.id}`}
                            method="patch"
                            onSuccess={() => setRenaming(false)}
                            className="mt-3 flex flex-wrap items-end gap-3"
                        >
                            {({ errors, processing }) => (
                                <>
                                    <label className="block">
                                        <span className="mb-1 block text-[11.5px] text-kumo-subtle">Nama</span>
                                        <input
                                            name="name"
                                            defaultValue={project.name}
                                            required
                                            maxLength={80}
                                            aria-invalid={errors.name ? true : undefined}
                                            aria-describedby={errors.name ? 'rename-name-error' : undefined}
                                            className={`${inputClass} w-[240px]`}
                                        />
                                        {errors.name && (
                                            <span
                                                id="rename-name-error"
                                                className="mt-1 block text-[11.5px] text-kumo-danger"
                                            >
                                                {errors.name}
                                            </span>
                                        )}
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-[11.5px] text-kumo-subtle">Slug</span>
                                        <input
                                            name="slug"
                                            defaultValue={project.slug}
                                            maxLength={40}
                                            aria-invalid={errors.slug ? true : undefined}
                                            aria-describedby={errors.slug ? 'rename-slug-error' : undefined}
                                            className={`${inputClass} w-[200px] font-mono`}
                                        />
                                        {errors.slug && (
                                            <span
                                                id="rename-slug-error"
                                                className="mt-1 block text-[11.5px] text-kumo-danger"
                                            >
                                                {errors.slug}
                                            </span>
                                        )}
                                    </label>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Menyimpan…' : 'Simpan'}
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        onClick={() => setRenaming(false)}
                                        disabled={processing}
                                    >
                                        Batal
                                    </Button>
                                </>
                            )}
                        </Form>
                    </section>
                )}

                <section>
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">Service</h2>
                        <span className="text-[12px] text-kumo-subtle">{services.length} Service</span>
                    </div>

                    {services.length === 0 ? (
                        <div className="flex flex-col items-center justify-center rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line px-6 py-12 text-center">
                            <h3 className="text-[15px] font-medium">Belum ada Service</h3>
                            <p className="mt-1 max-w-md text-[12.5px] text-kumo-subtle">
                                Service dibangun dari repository Git dan di-deploy sebagai container.
                            </p>
                            {can_manage && (
                                <Button
                                    variant="primary"
                                    type="button"
                                    onClick={() => setServiceModal(true)}
                                    icon={Plus}
                                    className="mt-4"
                                >
                                    Service baru
                                </Button>
                            )}
                        </div>
                    ) : (
                        <div className="overflow-hidden rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                            {services.map((service) => (
                                <Link
                                    key={service.id}
                                    href={`/dashboard/services/${service.id}`}
                                    className="flex items-center gap-4 border-b border-kumo-hairline px-4 py-3 no-underline transition last:border-b-0 hover:bg-kumo-tint"
                                >
                                    <Dot status={service.status} />
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] font-medium text-kumo-strong">
                                            {service.name}
                                        </p>
                                        <p className="truncate font-mono text-[11.5px] text-kumo-subtle">
                                            {service.repoUrl.replace(/^https:\/\//, '')} @ {service.branch}
                                        </p>
                                    </div>
                                    <span className="hidden text-[12px] text-kumo-subtle sm:block">
                                        {serviceStatusLabel(service.status)}
                                    </span>
                                    <span className="hidden text-[12px] text-kumo-subtle tabular-nums md:block">
                                        {service.cpuLimit} CPU · {service.memoryLimitMb} MB
                                    </span>
                                </Link>
                            ))}
                        </div>
                    )}
                </section>

                <section className="mt-8">
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                            Database
                        </h2>
                        <span className="text-[12px] text-kumo-subtle">
                            {database.database === null ? '0 / 1 Database' : '1 / 1 Database'}
                        </span>
                    </div>

                    {database.database === null ? (
                        <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                            <h3 className="text-[14px] font-medium">Belum ada Database</h3>
                            <p className="mt-1 max-w-lg text-[12.5px] text-kumo-subtle">
                                Database platform berjalan di network Project yang sama dan diakses Service lewat alias{' '}
                                <span className="font-mono text-kumo-default">db</span>.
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
                                                {({ id, describedBy, invalid }) => (
                                                    <select
                                                        id={id}
                                                        aria-describedby={describedBy}
                                                        aria-invalid={invalid}
                                                        name="engine"
                                                        defaultValue="postgres"
                                                        className={inputClass}
                                                    >
                                                        <option value="postgres">PostgreSQL 16</option>
                                                        <option value="mysql">MySQL 8</option>
                                                    </select>
                                                )}
                                            </Field>
                                            <Field label="Batas penyimpanan (MB)" error={errors.storage_limit_mb}>
                                                {({ id, describedBy, invalid }) => (
                                                    <input
                                                        id={id}
                                                        aria-describedby={describedBy}
                                                        aria-invalid={invalid}
                                                        name="storage_limit_mb"
                                                        type="number"
                                                        min={1}
                                                        max={1024}
                                                        defaultValue={1024}
                                                        className={inputClass}
                                                    />
                                                )}
                                            </Field>
                                            <Button variant="primary" type="submit" disabled={processing}>
                                                {processing ? 'Menyiapkan…' : 'Buat Database'}
                                            </Button>
                                        </>
                                    )}
                                </Form>
                            ) : (
                                <p className="mt-3 text-[12px] text-kumo-subtle">
                                    Hanya owner atau admin yang bisa membuat Database.
                                </p>
                            )}
                        </div>
                    ) : (
                        <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-3">
                                    <span
                                        className={`size-2 rounded-full ${
                                            database.database.status === 'running'
                                                ? 'bg-kumo-success'
                                                : database.database.status === 'provisioning'
                                                  ? 'bg-kumo-warning'
                                                  : 'bg-kumo-interact'
                                        }`}
                                    />
                                    <div>
                                        <p className="text-[13px] font-medium text-kumo-strong">
                                            {database.database.engine === 'mysql' ? 'MySQL' : 'PostgreSQL'}{' '}
                                            {database.database.version}
                                        </p>
                                        <p className="font-mono text-[11.5px] text-kumo-subtle">
                                            {database.database.databaseName} · {database.database.username}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-[12px] text-kumo-subtle">
                                        {database.database.usageMb === null
                                            ? 'Usage tidak tersedia'
                                            : `${database.database.usageMb} MB / ${database.database.storageLimitMb} MB`}
                                    </span>
                                    {can_manage && (
                                        <>
                                            {database.database.phpMyAdmin.enabled && (
                                                <LinkButton
                                                    variant="secondary"
                                                    size="sm"
                                                    href={`/dashboard/projects/${project.id}/database/phpmyadmin`}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                >
                                                    phpMyAdmin
                                                </LinkButton>
                                            )}
                                            <Form
                                                action={`/dashboard/projects/${project.id}/database/rotate`}
                                                method="post"
                                            >
                                                {({ processing }) => (
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        type="submit"
                                                        disabled={processing}
                                                    >
                                                        Rotate
                                                    </Button>
                                                )}
                                            </Form>
                                            <Button
                                                variant="secondary-destructive"
                                                type="button"
                                                onClick={() => setDatabaseDeleteOpen(true)}
                                            >
                                                Hapus
                                            </Button>
                                        </>
                                    )}
                                </div>
                            </div>

                            {database.needsRedeploy && (
                                <Banner
                                    className="mt-3"
                                    size="sm"
                                    variant="alert"
                                    description="Kredensial Database berubah. Deploy ulang Service agar DATABASE_URL baru dipakai."
                                />
                            )}

                            {can_manage && database.database.connectionString && (
                                <div className="mt-4">
                                    <p className="mb-1 text-[11.5px] text-kumo-subtle">Connection string</p>
                                    <code className="block overflow-x-auto rounded-md bg-kumo-elevated ring ring-kumo-hairline px-3 py-2 font-mono text-[11.5px] whitespace-nowrap text-kumo-default">
                                        {database.database.connectionString}
                                    </code>
                                </div>
                            )}
                        </div>
                    )}
                </section>

                <section className="mt-8">
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-[13px] font-semibold tracking-wide text-kumo-default uppercase">
                            Object Storage
                        </h2>
                        <span className="text-[12px] text-kumo-subtle">{storage.buckets.length} Bucket</span>
                    </div>

                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <p className="text-[12.5px] text-kumo-subtle">
                            Endpoint S3: <span className="font-mono text-kumo-default">{storage.endpoint}</span>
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
                                            {({ id, describedBy, invalid }) => (
                                                <input
                                                    id={id}
                                                    aria-describedby={describedBy}
                                                    aria-invalid={invalid}
                                                    name="name"
                                                    required
                                                    minLength={3}
                                                    maxLength={63}
                                                    placeholder="assets"
                                                    className={inputClass}
                                                />
                                            )}
                                        </Field>
                                        <Field label="Kuota (MB)" error={errors.quota_mb}>
                                            {({ id, describedBy, invalid }) => (
                                                <input
                                                    id={id}
                                                    aria-describedby={describedBy}
                                                    aria-invalid={invalid}
                                                    name="quota_mb"
                                                    type="number"
                                                    min={1}
                                                    max={1024}
                                                    defaultValue={1024}
                                                    className={inputClass}
                                                />
                                            )}
                                        </Field>
                                        <label className="flex h-[36px] items-center gap-2 text-[12.5px] text-kumo-subtle">
                                            <input name="public" type="checkbox" className="accent-kumo-brand" />
                                            Publik
                                        </label>
                                        <Button variant="primary" type="submit" disabled={processing}>
                                            {processing ? 'Menyiapkan…' : 'Buat Bucket'}
                                        </Button>
                                    </>
                                )}
                            </Form>
                        )}

                        {storage.buckets.length > 0 && (
                            <div className="mt-4 divide-y divide-kumo-hairline overflow-hidden rounded-md border border-kumo-line">
                                {storage.buckets.map((bucket) => {
                                    const secret = bucketSecrets[bucket.id];
                                    return (
                                        <div key={bucket.id} className="px-4 py-3">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={`size-1.5 rounded-full ${
                                                            bucket.status === 'ready'
                                                                ? 'bg-kumo-success'
                                                                : bucket.status === 'provisioning'
                                                                  ? 'bg-kumo-warning'
                                                                  : 'bg-kumo-danger'
                                                        }`}
                                                    />
                                                    <span className="font-mono text-[13px] text-kumo-strong">
                                                        {bucket.name}
                                                    </span>
                                                    <span className="text-[11.5px] text-kumo-subtle">
                                                        {bucket.public ? 'Publik' : 'Privat'} · {bucket.status} ·{' '}
                                                        {bucket.usageMb === null
                                                            ? `${bucket.quotaMb} MB`
                                                            : `${bucket.usageMb} / ${bucket.quotaMb} MB`}
                                                    </span>
                                                </div>
                                                {can_manage && (
                                                    <div className="flex items-center gap-2">
                                                        <Button
                                                            variant="secondary"
                                                            size="sm"
                                                            type="button"
                                                            onClick={() => void revealBucket(bucket)}
                                                        >
                                                            {secret ? 'Sembunyikan' : 'Reveal'}
                                                        </Button>
                                                        <Button
                                                            variant="secondary-destructive"
                                                            size="sm"
                                                            type="button"
                                                            onClick={() => setBucketDelete(bucket)}
                                                        >
                                                            Hapus
                                                        </Button>
                                                    </div>
                                                )}
                                            </div>
                                            {secret && (
                                                <div className="mt-2 grid gap-1 rounded-md bg-kumo-elevated ring ring-kumo-hairline p-2 font-mono text-[11.5px]">
                                                    <span className="text-kumo-subtle">
                                                        Access Key:{' '}
                                                        <span className="text-kumo-default">{secret.accessKey}</span>
                                                    </span>
                                                    <span className="text-kumo-subtle">
                                                        Secret Key:{' '}
                                                        <span className="text-kumo-default">{secret.secretKey}</span>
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
                    <section className="mt-8 rounded-lg bg-kumo-danger-tint p-5 ring ring-kumo-danger/25">
                        <h2 className="text-[13px] font-semibold text-kumo-danger">Area berbahaya</h2>
                        <p className="mt-1 text-[12.5px] text-kumo-subtle">
                            Menghapus Project menghapus semua Service dan Database di dalamnya.
                        </p>
                        <Button
                            variant="secondary-destructive"
                            type="button"
                            className="mt-3"
                            onClick={() => setDeleteOpen(true)}
                        >
                            Hapus Project
                        </Button>
                    </section>
                )}
            </ConsoleShell>

            {bucketDelete && (
                <Form
                    action={`/dashboard/projects/${project.id}/storage/${bucketDelete.id}`}
                    method="delete"
                    onSuccess={() => setBucketDelete(null)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setBucketDelete(null)}
                            title="Hapus Bucket"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => setBucketDelete(null)}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="destructive" type="submit" disabled={processing}>
                                        Hapus Bucket
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-3">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Semua objek di Bucket ikut terhapus. Ketik{' '}
                                    <span className="font-mono text-kumo-default">{bucketDelete.name}</span> untuk
                                    konfirmasi.
                                </p>
                                <input
                                    name="confirmation"
                                    required
                                    placeholder={bucketDelete.name}
                                    autoFocus
                                    aria-invalid={errors.confirmation ? true : undefined}
                                    aria-describedby={errors.confirmation ? 'bucket-confirmation-error' : undefined}
                                    className={inputClass}
                                />
                                {errors.confirmation && (
                                    <p id="bucket-confirmation-error" className="text-[12px] text-kumo-danger">
                                        {errors.confirmation}
                                    </p>
                                )}
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            {databaseDeleteOpen && database.database && (
                <Form
                    action={`/dashboard/projects/${project.id}/database`}
                    method="delete"
                    onSuccess={() => setDatabaseDeleteOpen(false)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setDatabaseDeleteOpen(false)}
                            title="Hapus Database"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => setDatabaseDeleteOpen(false)}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="destructive" type="submit" disabled={processing}>
                                        Hapus Database
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-3">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Menghapus Database ikut menghapus seluruh datanya. Ketik{' '}
                                    <span className="font-mono text-kumo-default">{project.name}</span> untuk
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
                                    <p className="text-[12px] text-kumo-danger">{errors.confirmation}</p>
                                )}
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            {serviceModal && (
                <Form
                    action={`/dashboard/projects/${project.id}/services`}
                    method="post"
                    onSuccess={() => setServiceModal(false)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setServiceModal(false)}
                            title="Service baru"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        onClick={() => setServiceModal(false)}
                                        disabled={processing}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Membuat…' : 'Buat Service'}
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-4">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Service dibangun dari branch repository. Deploy pertama dijalankan dari halaman
                                    Service.
                                </p>
                                <Field label="Nama Service" error={errors.name}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="name"
                                            required
                                            maxLength={80}
                                            placeholder="api"
                                            autoFocus
                                            className={inputClass}
                                        />
                                    )}
                                </Field>
                                <Field label="URL repository" error={errors.repo_url}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="repo_url"
                                            required
                                            placeholder="https://github.com/owner/repo"
                                            className={inputClass}
                                        />
                                    )}
                                </Field>
                                <div className="grid grid-cols-2 gap-3">
                                    <Field label="Branch" error={errors.branch}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="branch"
                                                placeholder="main"
                                                className={inputClass}
                                            />
                                        )}
                                    </Field>
                                    <Field label="Port container" error={errors.container_port}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="container_port"
                                                type="number"
                                                min={1}
                                                max={65535}
                                                placeholder="3000"
                                                className={inputClass}
                                            />
                                        )}
                                    </Field>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <Field label="Path Dockerfile" error={errors.dockerfile_path}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="dockerfile_path"
                                                placeholder="Dockerfile"
                                                className={inputClass}
                                            />
                                        )}
                                    </Field>
                                    <Field label="Health path" error={errors.health_path}>
                                        {({ id, describedBy, invalid }) => (
                                            <input
                                                id={id}
                                                aria-describedby={describedBy}
                                                aria-invalid={invalid}
                                                name="health_path"
                                                placeholder="/health"
                                                className={inputClass}
                                            />
                                        )}
                                    </Field>
                                </div>
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            {deleteOpen && (
                <Form
                    action={`/dashboard/projects/${project.id}`}
                    method="delete"
                    onSuccess={() => setDeleteOpen(false)}
                >
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setDeleteOpen(false)}
                            title="Hapus Project"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onClick={() => setDeleteOpen(false)}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="destructive" type="submit" disabled={processing}>
                                        Hapus Project
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-3">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Tindakan ini tidak bisa dibatalkan. Ketik{' '}
                                    <span className="font-mono text-kumo-default">{project.name}</span> untuk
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
                                    <p className="text-[12px] text-kumo-danger">{errors.confirmation}</p>
                                )}
                            </div>
                        </Modal>
                    )}
                </Form>
            )}

            <ConfirmModal
                open={rotateOpen}
                onClose={() => setRotateOpen(false)}
                title="Rotate kredensial Database"
                description={database.database ? database.database.username : undefined}
                action={`/dashboard/projects/${project.id}/database/rotate`}
                method="post"
                confirmLabel="Rotate kredensial"
                tone="primary"
            >
                <p className="text-[12.5px] text-kumo-subtle">
                    Password baru dibuat dan password lama langsung berhenti berlaku. Deploy ulang Service agar
                    DATABASE_URL baru dipakai.
                </p>
            </ConfirmModal>
        </>
    );
}
