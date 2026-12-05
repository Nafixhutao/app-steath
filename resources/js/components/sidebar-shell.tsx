import { Sidebar, useSidebar } from '@cloudflare/kumo';
import { Form, Link, usePage } from '@inertiajs/react';
import { SignOut, type Icon } from '@phosphor-icons/react';
import { useCallback, useState, type ReactNode } from 'react';

import { activeNavigationHref } from '../lib/navigation';
import { Button } from './ui';

export interface ShellNavItem {
    href: string;
    label: string;
    icon: Icon;
}

/**
 * The dashboard's chrome: Cloudflare's own `Sidebar` on the left, page content on
 * the right. `Sidebar` owns the mobile sheet, the collapsed icon rail, the focus
 * trap and the collapsed-state tooltips, so the console gets that behaviour from
 * Kumo rather than a hand-rolled menu.
 *
 * Navigation goes through Inertia's `Link` via Kumo's `LinkProvider` (wired in
 * `app.tsx`), so menu clicks stay client-side.
 */
export function AppShell({
    brand,
    badge,
    nav,
    user,
    title,
    description,
    actions,
    children,
}: {
    brand: ReactNode;
    badge?: string;
    nav: ShellNavItem[];
    user: { name: string; email: string };
    title: string;
    description?: string;
    actions?: ReactNode;
    children: ReactNode;
}) {
    const path = usePage().url.split('?')[0];
    const activeHref = activeNavigationHref(path, nav);
    const initials = (user.name || user.email).trim().charAt(0).toUpperCase();
    const [open, setOpen] = useSidebarPreference();

    return (
        <Sidebar.Provider
            collapsible="icon"
            open={open}
            onOpenChange={setOpen}
            className="h-svh overflow-hidden bg-kumo-canvas text-kumo-strong"
        >
            <Sidebar>
                <Sidebar.Header>
                    {brand}
                    {badge && (
                        <span className="ml-1 rounded-full border border-kumo-line bg-kumo-tint px-2 py-0.5 text-[10.5px] font-medium tracking-wide text-kumo-default uppercase group-data-[state=collapsed]/sidebar:hidden">
                            {badge}
                        </span>
                    )}
                </Sidebar.Header>

                <Sidebar.Content>
                    <Sidebar.Group>
                        <Sidebar.Menu>
                            {nav.map((item) => (
                                <Sidebar.MenuButton
                                    key={item.href}
                                    href={item.href}
                                    icon={item.icon}
                                    tooltip={item.label}
                                    active={activeHref === item.href}
                                >
                                    {item.label}
                                </Sidebar.MenuButton>
                            ))}
                        </Sidebar.Menu>
                    </Sidebar.Group>
                </Sidebar.Content>

                <Sidebar.Footer>
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span
                            aria-hidden="true"
                            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-kumo-tint text-[11.5px] font-semibold text-kumo-strong"
                        >
                            {initials}
                        </span>
                        <div className="min-w-0 group-data-[state=collapsed]/sidebar:hidden">
                            <p className="truncate text-[12px] leading-tight font-medium text-kumo-default">
                                {user.name}
                            </p>
                            <p className="truncate text-[11px] leading-tight text-kumo-subtle">{user.email}</p>
                        </div>
                    </div>

                    <Form
                        action="/logout"
                        method="post"
                        className="shrink-0 group-data-[state=collapsed]/sidebar:hidden"
                    >
                        {({ processing }) => (
                            <Button
                                type="submit"
                                variant="ghost"
                                size="sm"
                                shape="square"
                                icon={SignOut}
                                aria-label="Keluar"
                                disabled={processing}
                            />
                        )}
                    </Form>
                </Sidebar.Footer>
            </Sidebar>

            <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
                <div className="mx-auto w-full max-w-6xl flex-1 px-5 py-6 sm:px-6 sm:py-8">
                    <div className="flex flex-wrap items-end justify-between gap-4">
                        <div className="flex min-w-0 items-start gap-2">
                            <Sidebar.Trigger className="mt-0.5 md:hidden" aria-label="Buka navigasi" />
                            <div className="min-w-0">
                                <h1 className="text-[24px] font-semibold tracking-tight text-kumo-strong">{title}</h1>
                                {description && <p className="mt-1 text-[13px] text-kumo-subtle">{description}</p>}
                            </div>
                        </div>

                        <div className="flex items-center gap-2">
                            {actions}
                            <NavToggle />
                        </div>
                    </div>

                    <div className="mt-6">{children}</div>
                </div>
            </main>
        </Sidebar.Provider>
    );
}

/** Desktop collapse control; the label states what the click will do. */
function NavToggle() {
    const { open } = useSidebar();

    return (
        <Sidebar.Trigger
            className="hidden md:flex"
            aria-label={open ? 'Ciutkan navigasi' : 'Bentangkan navigasi'}
            title={open ? 'Ciutkan navigasi' : 'Bentangkan navigasi'}
        />
    );
}

/**
 * Every page renders its own shell, so the collapse state has to outlive the
 * page swap; without this the rail would spring back open after each click.
 */
function useSidebarPreference(): [boolean, (open: boolean) => void] {
    const [open, setOpen] = useState(() => {
        if (typeof window === 'undefined') {
            return true;
        }

        return window.localStorage.getItem('sidebar:collapsed') !== '1';
    });

    const update = useCallback((next: boolean) => {
        setOpen(next);
        window.localStorage.setItem('sidebar:collapsed', next ? '0' : '1');
    }, []);

    return [open, update];
}

/** Brand mark at the top of the sidebar; stays a client-side navigation. */
export function ShellBrand({ href, name }: { href: string; name: string }) {
    return (
        <Link href={href} className="flex min-w-0 items-center gap-2.5 no-underline">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-mark text-[13px] font-bold text-white">
                S
            </span>
            <span className="truncate text-[14px] font-semibold tracking-tight text-kumo-strong group-data-[state=collapsed]/sidebar:hidden">
                {name}
            </span>
        </Link>
    );
}
