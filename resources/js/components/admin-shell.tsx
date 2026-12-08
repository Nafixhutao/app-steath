import {
    ChartBar,
    ChatCircleDots,
    Flag,
    Gear,
    HardDrives,
    House,
    ListChecks,
    MagnifyingGlass,
    Path,
    Plugs,
    Pulse,
    Scroll,
    Siren,
    Stack,
    SquaresFour,
    Users,
    WarningOctagon,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import { AppShell, ShellBrand, type ShellNavGroup, type ShellNavItem } from './sidebar-shell';
import { Badge } from './ui';

export interface AdminUser {
    id: string;
    name: string;
    email: string;
    platform_admin: boolean;
}

const navigation: ShellNavGroup[] = [
    {
        label: 'Utama',
        items: [
            { href: '/admin', label: 'Ringkasan', icon: SquaresFour },
            { href: '/admin/usage', label: 'Pemakaian', icon: ChartBar },
            { href: '/admin/status', label: 'Status', icon: Pulse },
        ],
    },
    {
        label: 'Pelanggan',
        items: [
            { href: '/admin/users', label: 'Pengguna', icon: Users },
            { href: '/admin/providers', label: 'Provider', icon: Plugs },
            { href: '/admin/abuse-reports', label: 'Abuse', icon: Flag },
        ],
    },
    {
        label: 'Sistem',
        items: [
            { href: '/admin/infrastructure', label: 'Infrastruktur', icon: HardDrives },
            { href: '/admin/workers', label: 'Worker', icon: Stack },
            { href: '/admin/runs', label: 'Job', icon: ListChecks },
        ],
    },
    {
        label: 'Operasional',
        items: [
            { href: '/admin/logs', label: 'Log', icon: Scroll },
            { href: '/admin/errors', label: 'Error', icon: WarningOctagon },
            { href: '/admin/incidents', label: 'Insiden', icon: Siren },
            { href: '/admin/findings', label: 'Temuan', icon: MagnifyingGlass },
            { href: '/admin/traces', label: 'Trace', icon: Path },
        ],
    },
    {
        label: 'Platform',
        items: [
            { href: '/admin/ai-chat', label: 'AI Chat', icon: ChatCircleDots },
            { href: '/admin/settings', label: 'Pengaturan', icon: Gear },
        ],
    },
];

/** Way back to the tenant console; the admin area is a separate shell. */
const footerNavigation: ShellNavItem[] = [{ href: '/dashboard', label: 'Dashboard saya', icon: House }];

export function formatTime(value: string | null): string {
    if (!value) {
        return 'belum ada';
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
    return (
        <AppShell
            brand={<ShellBrand href="/admin" name="Stealth" />}
            badge="Admin"
            nav={navigation}
            footerNav={footerNavigation}
            user={{ name: user.name, email: user.email }}
            title={title}
            description={description}
            actions={actions}
        >
            {children}
        </AppShell>
    );
}

export function StatusBadge({ status }: { status: string }) {
    return <Badge status={status} />;
}
