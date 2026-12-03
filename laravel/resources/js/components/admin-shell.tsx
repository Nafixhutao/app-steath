import { Form, Link, usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';

export interface AdminUser {
    id: string;
    name: string;
    email: string;
    platform_admin: boolean;
}

const navigation = [
    { href: '/admin', label: 'Overview' },
    { href: '/admin/ai-chat', label: 'AI Chat' },
    { href: '/admin/users', label: 'Users' },
    { href: '/admin/providers', label: 'Providers' },
    { href: '/admin/usage', label: 'Usage' },
    { href: '/admin/infrastructure', label: 'Infrastructure' },
    { href: '/admin/workers', label: 'Workers' },
    { href: '/admin/runs', label: 'Runs' },
    { href: '/admin/logs', label: 'Logs' },
    { href: '/admin/errors', label: 'Errors' },
    { href: '/admin/incidents', label: 'Incidents' },
    { href: '/admin/findings', label: 'Findings' },
    { href: '/admin/traces', label: 'Traces' },
    { href: '/admin/abuse-reports', label: 'Abuse' },
    { href: '/admin/status', label: 'Status' },
    { href: '/admin/settings', label: 'Settings' },
];

export function formatTime(value: string | null): string {
    if (!value) {
        return '—';
    }

    return new Date(value).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export default function AdminShell({
    user,
    title,
    description,
    actions,
    children,
}: {
    user: AdminUser;
    title: string;
    description?: string;
    actions?: ReactNode;
    children: ReactNode;
}) {
    const page = usePage();
    const path = page.url.split('?')[0];

    return (
        <div className="min-h-screen bg-[#08090a] text-zinc-100">
            <header className="sticky top-0 z-30 border-b border-white/10 bg-[#08090a]/95 backdrop-blur">
                <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
                    <div className="flex min-w-0 items-center gap-2.5">
                        <Link href="/admin" className="flex items-center gap-2.5 no-underline">
                            <div className="flex size-7 items-center justify-center rounded-md bg-[#f6821f] text-[13px] font-bold text-black">
                                S
                            </div>
                            <span className="text-[14px] font-semibold tracking-tight text-zinc-100">Stealth</span>
                        </Link>
                        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10.5px] font-medium tracking-wide text-zinc-400 uppercase">
                            Admin
                        </span>
                    </div>

                    <div className="flex items-center gap-4">
                        <div className="hidden text-right sm:block">
                            <p className="text-[12px] leading-tight font-medium text-zinc-200">{user.name}</p>
                            <p className="text-[11px] leading-tight text-zinc-500">{user.email}</p>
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

                <nav className="mx-auto flex max-w-6xl flex-wrap items-center gap-1 px-6 pb-2">
                    {navigation.map((item) => {
                        const active = path === item.href;

                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                className={`rounded-md px-2.5 py-1.5 text-[12.5px] no-underline transition ${
                                    active
                                        ? 'bg-white/[0.06] text-zinc-100'
                                        : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-200'
                                }`}
                            >
                                {item.label}
                            </Link>
                        );
                    })}
                    <Link
                        href="/dashboard"
                        className="ml-auto rounded-md px-2.5 py-1.5 text-[12.5px] text-zinc-500 no-underline transition hover:text-[#f9a45c]"
                    >
                        Dashboard saya →
                    </Link>
                </nav>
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

export function StatusBadge({ status }: { status: string }) {
    const tone =
        status === 'running' || status === 'succeeded' || status === 'completed' || status === 'healthy'
            ? 'bg-emerald-500/10 text-emerald-400'
            : status === 'failed' || status === 'unhealthy' || status === 'critical'
              ? 'bg-red-500/10 text-red-400'
              : status === 'queued' || status === 'pending'
                ? 'bg-amber-500/10 text-amber-400'
                : 'bg-white/5 text-zinc-400';

    return (
        <span className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${tone}`}>{status.replaceAll('_', ' ')}</span>
    );
}
