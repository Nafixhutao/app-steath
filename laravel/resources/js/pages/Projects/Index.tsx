import { Form, Head, Link } from '@inertiajs/react';
import { useMemo, useState } from 'react';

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

interface Props {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    projects: ProjectSummary[];
    can_manage: boolean;
}

export const projectsPerOrganization = 3;

export default function ProjectsIndex({ user, organization, member, projects, can_manage }: Props) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');

    const filtered = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return projects;
        return projects.filter(
            (project) => project.name.toLowerCase().includes(query) || project.slug.toLowerCase().includes(query),
        );
    }, [projects, search]);

    const atLimit = projects.length >= projectsPerOrganization;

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
                        <span className="text-[12px] text-zinc-500 tabular-nums">
                            {projects.length} / {projectsPerOrganization} Project
                        </span>
                        {can_manage && (
                            <button
                                type="button"
                                onClick={() => setOpen(true)}
                                disabled={atLimit}
                                title={atLimit ? 'Batas Project tercapai' : undefined}
                                className="inline-flex min-h-[34px] items-center gap-2 rounded-md bg-[#f6821f] px-3.5 py-2 text-[13px] font-medium text-[#07130d] transition hover:bg-[#f9a45c] disabled:cursor-not-allowed disabled:opacity-45"
                            >
                                <span className="text-[16px] leading-none">+</span>
                                Project baru
                            </button>
                        )}
                    </div>
                }
            >
                {projects.length > 0 && (
                    <div className="mb-4 flex items-center gap-3">
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Cari Project"
                            className="h-[34px] w-[240px] rounded-md border border-white/10 bg-white/[0.03] px-3 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]"
                        />
                    </div>
                )}

                {projects.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-white/[0.02] px-8 py-16 text-center">
                        <h2 className="text-[16px] font-medium">Belum ada Project</h2>
                        <p className="mt-1.5 max-w-md text-[13px] text-zinc-500">
                            Satu Project menampung Service, Database, dan Domain untuk satu aplikasi.
                        </p>
                        {can_manage && (
                            <button
                                type="button"
                                onClick={() => setOpen(true)}
                                className="mt-5 inline-flex items-center gap-2 rounded-md bg-[#f6821f] px-3.5 py-2 text-[13px] font-medium text-[#07130d] transition hover:bg-[#f9a45c]"
                            >
                                <span className="text-[16px] leading-none">+</span>
                                Project baru
                            </button>
                        )}
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-6 py-10 text-center text-[13px] text-zinc-400">
                        Tidak ada Project yang cocok dengan “{search}”.
                    </div>
                ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
                        {filtered.map((project) => (
                            <Link
                                key={project.id}
                                href={`/dashboard/projects/${project.id}`}
                                className="group flex min-h-[112px] flex-col justify-between rounded-xl border border-white/10 bg-white/[0.02] p-4 no-underline transition hover:border-white/20 hover:bg-white/[0.04]"
                            >
                                <div>
                                    <h3 className="truncate text-[14px] font-medium text-zinc-100">{project.name}</h3>
                                    <p className="mt-0.5 truncate font-mono text-[12px] text-zinc-500">
                                        {project.slug}
                                    </p>
                                </div>
                                <div className="mt-4 flex items-center gap-3 border-t border-white/5 pt-2.5 text-[12px] text-zinc-500">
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
                                            className={`size-1.5 rounded-full ${project.status === 'active' ? 'bg-emerald-400' : 'bg-zinc-600'}`}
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
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16">
                    <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#101214] shadow-2xl">
                        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                            <h2 className="text-[14px] font-semibold">Project baru</h2>
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="text-zinc-500 transition hover:text-zinc-200"
                                aria-label="Tutup"
                            >
                                ✕
                            </button>
                        </div>

                        <Form action="/dashboard/projects" method="post" onSuccess={() => setOpen(false)}>
                            {({ errors, processing }) => (
                                <>
                                    <div className="space-y-4 px-5 py-5">
                                        <p className="text-[12.5px] text-zinc-500">
                                            Setiap Project punya environment terisolasi untuk Service dan satu Database.
                                        </p>

                                        <label className="block">
                                            <span className="mb-1.5 block text-[12.5px] font-medium text-zinc-300">
                                                Nama Project
                                            </span>
                                            <input
                                                name="name"
                                                required
                                                maxLength={80}
                                                placeholder="mis. API Toko"
                                                autoFocus
                                                className="h-[38px] w-full rounded-md border border-white/10 bg-black/40 px-3 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]"
                                            />
                                            {errors.name && (
                                                <span className="mt-1 block text-[12px] text-red-400">
                                                    {errors.name}
                                                </span>
                                            )}
                                        </label>

                                        <label className="block">
                                            <span className="mb-1.5 block text-[12.5px] font-medium text-zinc-300">
                                                Slug
                                            </span>
                                            <input
                                                name="slug"
                                                maxLength={40}
                                                placeholder="api-toko"
                                                className="h-[38px] w-full rounded-md border border-white/10 bg-black/40 px-3 font-mono text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]"
                                            />
                                            <span className="mt-1 block text-[11.5px] text-zinc-500">
                                                Kosongkan untuk dibuat dari nama. Dipakai di hostname Service.
                                            </span>
                                            {errors.slug && (
                                                <span className="mt-1 block text-[12px] text-red-400">
                                                    {errors.slug}
                                                </span>
                                            )}
                                        </label>
                                    </div>

                                    <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
                                        <button
                                            type="button"
                                            onClick={() => setOpen(false)}
                                            disabled={processing}
                                            className="rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-400 transition hover:text-zinc-200"
                                        >
                                            Batal
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] transition hover:bg-[#f9a45c] disabled:opacity-50"
                                        >
                                            {processing ? 'Membuat…' : 'Buat Project'}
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
