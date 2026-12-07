import {
    Archive,
    Buildings,
    ChartBar,
    Cube,
    Database,
    FolderSimple,
    Gear,
    Globe,
    Robot,
    SquaresFour,
    Users,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import { AppShell, ShellBrand, type ShellNavGroup } from './sidebar-shell';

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

const navigation: ShellNavGroup[] = [
    {
        label: 'Utama',
        items: [
            { href: '/dashboard', label: 'Ringkasan', icon: SquaresFour },
            { href: '/dashboard/usage', label: 'Pemakaian', icon: ChartBar },
        ],
    },
    {
        label: 'Bangun',
        items: [
            { href: '/dashboard/projects', label: 'Project', icon: FolderSimple },
            { href: '/dashboard/services', label: 'Service', icon: Cube },
            { href: '/dashboard/databases', label: 'Database', icon: Database },
            { href: '/dashboard/domains', label: 'Domain', icon: Globe },
            { href: '/dashboard/backups', label: 'Backup', icon: Archive },
            { href: '/dashboard/ai-agent', label: 'AI Agent', icon: Robot },
        ],
    },
    {
        label: 'Organisasi',
        items: [
            { href: '/dashboard/members', label: 'Anggota', icon: Users },
            { href: '/dashboard/organizations', label: 'Organization', icon: Buildings },
            { href: '/dashboard/settings', label: 'Pengaturan', icon: Gear },
        ],
    },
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
    const nav = user.platform_admin
        ? [...navigation, { label: 'Platform', items: [{ href: '/admin', label: 'Admin', icon: Buildings }] }]
        : navigation;

    return (
        <AppShell
            brand={<ShellBrand href="/dashboard" name="Stealth" />}
            nav={nav}
            user={{ name: organization.name, email: `${roleLabel(member.role)} · ${user.email}` }}
            title={title}
            description={description}
            actions={actions}
        >
            {children}
        </AppShell>
    );
}
