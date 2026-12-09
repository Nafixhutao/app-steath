import '../css/app.css';
import { KumoLocaleProvider, LinkProvider, type LinkComponentProps } from '@cloudflare/kumo';
import { createInertiaApp, Link, router } from '@inertiajs/react';
import { forwardRef } from 'react';

import { ErrorBoundary } from './components/error-boundary';
import { ToastProvider } from './components/toast';

/**
 * Kumo components render anchors; without this bridge a sidebar click would be a
 * full page load. `href` is the single prop both sides agree on, so Inertia's own
 * `Link` is handed straight through and every Kumo link navigates client-side.
 */
const InertiaLink = forwardRef<HTMLAnchorElement, LinkComponentProps>(({ href, onClick, ...rest }, ref) => (
    <Link
        href={href ?? ''}
        ref={ref}
        onClick={onClick as unknown as React.MouseEventHandler}
        {...(rest as Record<string, unknown>)}
    />
));
InertiaLink.displayName = 'InertiaLink';

void createInertiaApp({
    serverHead: true,
    progress: {
        color: 'var(--color-kumo-brand)',
    },
    withApp: (app, { page }) => (
        <ErrorBoundary key={page.url}>
            <LinkProvider component={InertiaLink}>
                <KumoLocaleProvider translations={{ layerDialog: { close: 'Close', cancel: 'Cancel' } }}>
                    <ToastProvider>{app}</ToastProvider>
                </KumoLocaleProvider>
            </LinkProvider>
        </ErrorBoundary>
    ),
});

if (import.meta.env.DEV && typeof document !== 'undefined') {
    document.addEventListener('laravel:restarted', (event) => {
        event.preventDefault();
        router.reload();
    });
}
