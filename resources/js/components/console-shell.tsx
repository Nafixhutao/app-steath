import { Form, Link } from '@inertiajs/react';
import type { ReactNode } from 'react';

export interface ConsoleUser {
    id: string;
    name: string;
    email: string;
    platform_admin: boolean;
}

export interface ConsoleOrganization {
    id: string;
    name: string;
    slug: string;
}

export interface ConsoleMember {
    id: string;
    role: string;
}

const navigation = [
    { href: '/dashboard', label: 'Ringkasan' },
    { href: '/dashboard/projects', label: 'Project' },
    { href: '/dashboard/services', label: 'Service' },
    { href: '/dashboard/databases', label: 'Database' },
    { href: '/dashboard/domains', label: 'Domain' },
    { href: '/dashboard/backups', label: 'Backup' },
    { href: '/dashboard/ai-agent', label: 'AI Agent' },
    { href: '/dashboard/settings', label: 'Pengaturan' },
    { href: '/dashboard/usage', label: 'Usage' },
    { href: '/dashboard/members', label: 'Anggota' },
    { href: '/dashboard/organizations', label: 'Organization' },
];

export function roleLabel(role: string): string {
    return role
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => entry.charAt(0).toUpperCase() + entry.slice(1))
        .join(', ');
}

export default function ConsoleShell({
    user,
    organization,
    member,
    title,
    description,
    actions,
    children,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    title: string;
    description?: string;
    actions?: ReactNode;
    children: ReactNode;
}) {
    return (
        <div className="min-h-screen bg-[#08090a] text-zinc-100">
            <header className="sticky top-0 z-30 border-b border-white/10 bg-[#08090a]/95 backdrop-blur">
                <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
                    <div className="flex min-w-0 items-center gap-5">
                        <Link href="/dashboard" className="flex shrink-0 items-center gap-2.5 no-underline">
                            <div className="flex size-7 items-center justify-center rounded-md bg-[#f6821f] text-[13px] font-bold text-black">
                                S
                            </div>
                            <span className="text-[14px] font-semibold tracking-tight text-zinc-100">Stealth</span>
                        </Link>

                        <nav className="flex items-center gap-1">
                            {navigation.map((item) => (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    className="rounded-md px-2.5 py-1.5 text-[12.5px] text-zinc-400 no-underline transition hover:bg-white/5 hover:text-zinc-100"
                                >
                                    {item.label}
                                </Link>
                            ))}
                            {user.platform_admin && (
                                <Link
                                    href="/admin"
                                    className="rounded-md px-2.5 py-1.5 text-[12.5px] text-zinc-400 no-underline transition hover:bg-white/5 hover:text-zinc-100"
                                >
                                    Admin
                                </Link>
                            )}
                        </nav>
                    </div>

                    <div className="flex items-center gap-3">
                        <div className="hidden text-right sm:block">
                            <p className="text-[12px] leading-tight font-medium text-zinc-200">{organization.name}</p>
                            <p className="text-[11px] leading-tight text-zinc-500">
                                {roleLabel(member.role)} · {user.email}
                            </p>
                        </div>
                        <Form action="/logout" method="post">
                            {({ processing }) => (
                                <button
                                    type="submit"
                                    disabled={processing}
                                    className="rounded-md border border-white/10 px-2.5 py-1.5 text-[11.5px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200"
                                >
                                    Keluar
                                </button>
                            )}
                        </Form>
                    </div>
                </div>
            </header>

            <main className="mx-auto max-w-6xl px-6 py-8">
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <h1 className="text-[24px] font-semibold tracking-tight">{title}</h1>
                        {description && <p className="mt-1 text-[13px] text-zinc-500">{description}</p>}
                    </div>
                    {actions}
                </div>

                <div className="mt-6">{children}</div>
            </main>
        </div>
    );
}
