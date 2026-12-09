import { Sidebar, useSidebar } from '@cloudflare/kumo';
import { Form, Link, usePage } from '@inertiajs/react';
import { SignOut, type Icon } from '@phosphor-icons/react';
import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react';

import { activeNavigationHref } from '../lib/navigation';
import { Button } from './ui';

export interface ShellNavItem {
    href: string;
    label: string;
    icon: Icon;
}

/** A titled run of links. Groups are what make a 16-item sidebar readable: the
 * label names the job the links below it do, and Kumo turns it into a hairline
 * when the rail is collapsed. */
export interface ShellNavGroup {
    label: string;
    items: ShellNavItem[];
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
    footerNav,
    user,
    title,
    description,
    actions,
    children,
}: {
    brand: ReactNode;
    badge?: string;
    /** Titled sections, in reading order. */
    nav: ShellNavGroup[];
    /** Links that leave the section grid — rendered below a rule so they do not
     * read as one more page in the list above them. */
    footerNav?: ShellNavItem[];
    user: { name: string; email: string };
    title: string;
    description?: string;
    actions?: ReactNode;
    children: ReactNode;
}) {
    const path = usePage().url.split('?')[0];
    const activeHref = activeNavigationHref(path, [...nav.flatMap((group) => group.items), ...(footerNav ?? [])]);
    const initials = (user.name || user.email).trim().charAt(0).toUpperCase();
    const [open, setOpen] = useSidebarPreference();
    const isMobile = useIsMobileLayout();

    return (
        <Sidebar.Provider
            collapsible="icon"
            // Kumo reads one `open` for both the desktop rail and the mobile
            // drawer. Handing it the stored preference on mobile opened the
            // drawer over the page on every load, so mobile gets `undefined`
            // and keeps Kumo's own closed-by-default drawer state.
            open={isMobile ? undefined : open}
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
                    {nav.map((group) => (
                        <Sidebar.Group key={group.label}>
                            {/* Kumo's label is body-sized by default, which makes it
                             * compete with the links it introduces. Shrinking it to a
                             * spaced micro-label turns the group into a heading. */}
                            <Sidebar.GroupLabel className="[&>div>div]:text-[10.5px] [&>div>div]:font-semibold [&>div>div]:tracking-[0.08em] [&>div>div]:uppercase">
                                {group.label}
                            </Sidebar.GroupLabel>
                            <Sidebar.Menu>
                                {group.items.map((item) => (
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
                    ))}

                    {footerNav && footerNav.length > 0 && (
                        <>
                            <Sidebar.Separator />
                            <Sidebar.Menu>
                                {footerNav.map((item) => (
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
                        </>
                    )}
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
                                aria-label="Sign out"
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
                            <Sidebar.Trigger className="mt-0.5 md:hidden" aria-label="Open navigation" />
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

/** True below Kumo's 768px sidebar breakpoint; mirrors its own media query. */
function useIsMobileLayout(): boolean {
    return useSyncExternalStore(
        (notify) => {
            const query = window.matchMedia('(max-width: 767px)');
            query.addEventListener('change', notify);

            return () => query.removeEventListener('change', notify);
        },
        () => window.matchMedia('(max-width: 767px)').matches,
        () => false,
    );
}

/** Brand lockup at the top of the sidebar; stays a client-side navigation. */
export function ShellBrand({ href, name }: { href: string; name: string }) {
    return (
        // Kumo moves focus here when the mobile drawer opens. The ring is
        // `ui-sdk`'s (4px, square); a radius at least keeps it off the corners.
        <Link href={href} className="flex min-w-0 items-center gap-2.5 rounded-lg no-underline!">
            <ShellMark />
            <span className="truncate text-[14px] font-semibold tracking-tight text-kumo-strong group-data-[state=collapsed]/sidebar:hidden">
                {name}
            </span>
        </Link>
    );
}

/**
 * The cat mark, drawn as a flat silhouette in the current ink colour.
 *
 * The source art is a white-only PNG with fine internal detail (eye, whisker
 * swoosh). Inside a 28px tile that detail collapses into a white blob, so the
 * mark is masked down to one colour instead: it keeps the outline that reads as
 * a cat and drops the interior lines that cannot survive the size. Colouring it
 * with `kumo-contrast` flips it dark-on-light and light-on-dark with the theme.
 * The mask points at the same `/stealth-cat.png` the sign-in page renders, so
 * there is still one piece of art in the repo.
 */
function ShellMark() {
    return (
        <span
            aria-hidden="true"
            className="size-7 shrink-0 bg-kumo-contrast [mask-image:url('/stealth-cat.png')] [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]"
        />
    );
}
