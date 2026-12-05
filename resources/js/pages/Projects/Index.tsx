import { Button } from '@cloudflare/kumo';
import { Form, Head, Link } from '@inertiajs/react';
import { Plus } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { Empty, Modal, inputClass } from '../../components/ui';

/** Search fields sit inline, so they take a fixed width instead of `w-full`. */
const searchClass = inputClass.replace('w-full', 'w-[240px]');

interface ProjectSummary {
    id: string;
    name: string;
    slug: string;
    serviceCount: number;
    databaseCount: number;
    databaseEngine: string | null;
    status: 'empty' | 'active';
}

/** Mirrors `Quotas::PROJECTS_PER_ORGANIZATION` in the Control Plane. */
export const projectsPerOrganization = 3;

interface Props {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    projects: ProjectSummary[];
    can_manage: boolean;
}

export default function ProjectsIndex({ user, organization, member, projects, can_manage }: Props) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');

    const atLimit = projects.length >= projectsPerOrganization;

    const filtered = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return projects;
        return projects.filter(
            (project) => project.name.toLowerCase().includes(query) || project.slug.toLowerCase().includes(query),
        );
    }, [projects, search]);

    return (
        <>
            <Head title="Project" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="Project"
                description="Semua Project dan Service di Organization ini."
                actions={
                    <div className="flex items-center gap-2.5">
                        <span className="text-[12px] text-kumo-subtle tabular-nums">
                            {projects.length} / {projectsPerOrganization} Project
                        </span>
                        {can_manage && (
                            <Button
                                variant="primary"
                                type="button"
                                onClick={() => setOpen(true)}
                                icon={Plus}
                                disabled={atLimit}
                                title={atLimit ? 'Batas Project tercapai' : undefined}
                            >
                                Project baru
                            </Button>
                        )}
                    </div>
                }
            >
                {projects.length > 0 && (
                    <div className="mb-4 flex items-center gap-3">
                        <label htmlFor="project-search" className="sr-only">
                            Cari Project
                        </label>
                        <input
                            id="project-search"
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Cari Project"
                            className={searchClass}
                        />
                    </div>
                )}

                {projects.length === 0 ? (
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                        <Empty
                            title="Belum ada Project"
                            hint="Satu Project menampung Service, Database, dan Domain untuk satu aplikasi."
                            action={
                                can_manage ? (
                                    <Button variant="primary" type="button" onClick={() => setOpen(true)} icon={Plus}>
                                        Project baru
                                    </Button>
                                ) : undefined
                            }
                        />
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line px-6 py-10 text-center text-[13px] text-kumo-subtle">
                        Tidak ada Project yang cocok dengan “{search}”.
                    </div>
                ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
                        {filtered.map((project) => (
                            <Link
                                key={project.id}
                                href={`/dashboard/projects/${project.id}`}
                                className="group flex min-h-[112px] flex-col justify-between rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-4 no-underline transition hover:bg-kumo-tint"
                            >
                                <div>
                                    <h3 className="truncate text-[14px] font-medium text-kumo-strong">
                                        {project.name}
                                    </h3>
                                    <p className="mt-0.5 truncate font-mono text-[12px] text-kumo-subtle">
                                        {project.slug}
                                    </p>
                                </div>
                                <div className="mt-4 flex items-center gap-3 border-t border-kumo-hairline pt-2.5 text-[12px] text-kumo-subtle">
                                    <span>{project.serviceCount} Service</span>
                                    <span>
                                        {project.databaseCount > 0
                                            ? project.databaseEngine === 'mysql'
                                                ? 'MySQL 8'
                                                : 'PostgreSQL 16'
                                            : 'Tanpa Database'}
                                    </span>
                                    <span className="ml-auto inline-flex items-center gap-1.5">
                                        <span
                                            className={`size-1.5 rounded-full ${project.status === 'active' ? 'bg-kumo-success' : 'bg-kumo-interact'}`}
                                        />
                                        {project.status === 'active' ? 'Aktif' : 'Kosong'}
                                    </span>
                                </div>
                            </Link>
                        ))}
                    </div>
                )}
            </ConsoleShell>

            {open && (
                <Form action="/dashboard/projects" method="post" onSuccess={() => setOpen(false)}>
                    {({ errors, processing }) => (
                        <Modal
                            open
                            onClose={() => setOpen(false)}
                            title="Project baru"
                            size="base"
                            footer={
                                <>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        onClick={() => setOpen(false)}
                                        disabled={processing}
                                    >
                                        Batal
                                    </Button>
                                    <Button variant="primary" type="submit" disabled={processing}>
                                        {processing ? 'Membuat…' : 'Buat Project'}
                                    </Button>
                                </>
                            }
                        >
                            <div className="space-y-4">
                                <p className="text-[12.5px] text-kumo-subtle">
                                    Setiap Project punya environment terisolasi untuk Service dan satu Database.
                                </p>

                                <label className="block">
                                    <span className="mb-1.5 block text-[12.5px] font-medium text-kumo-default">
                                        Nama Project
                                    </span>
                                    <input
                                        name="name"
                                        required
                                        maxLength={80}
                                        placeholder="mis. API Toko"
                                        autoFocus
                                        aria-invalid={errors.name ? true : undefined}
                                        aria-describedby={errors.name ? 'project-name-error' : undefined}
                                        className={`${inputClass} w-full`}
                                    />
                                    {errors.name && (
                                        <span
                                            id="project-name-error"
                                            className="mt-1 block text-[12px] text-kumo-danger"
                                        >
                                            {errors.name}
                                        </span>
                                    )}
                                </label>

                                <label className="block">
                                    <span className="mb-1.5 block text-[12.5px] font-medium text-kumo-default">
                                        Slug
                                    </span>
                                    <input
                                        name="slug"
                                        maxLength={40}
                                        placeholder="api-toko"
                                        aria-describedby="project-slug-hint project-slug-error"
                                        className={`${inputClass} w-full font-mono`}
                                    />
                                    <span id="project-slug-hint" className="mt-1 block text-[11.5px] text-kumo-subtle">
                                        Kosongkan untuk dibuat dari nama. Dipakai di hostname Service.
                                    </span>
                                    {errors.slug && (
                                        <span
                                            id="project-slug-error"
                                            className="mt-1 block text-[12px] text-kumo-danger"
                                        >
                                            {errors.slug}
                                        </span>
                                    )}
                                </label>
                            </div>
                        </Modal>
                    )}
                </Form>
            )}
        </>
    );
}
