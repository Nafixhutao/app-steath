import { cn, inputVariants } from '@cloudflare/kumo';
import type { ReactNode } from 'react';

/**
 * Auth surfaces use the same Kumo primitives as the rest of the console, so the
 * sign-in screen is the dashboard's design system rather than a second theme.
 */
export const authInputClass = cn(inputVariants({ size: 'lg', focusIndicator: true }), 'w-full');

export const authLinkClass = 'font-medium text-kumo-link no-underline hover:underline';

export function AuthBrand() {
    return (
        <div className="mb-8 flex items-center justify-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-md bg-mark text-[14px] font-bold text-white">
                S
            </div>
            <span className="text-[15px] font-semibold tracking-tight">Stealth</span>
        </div>
    );
}

export function AuthShell({
    title,
    description,
    children,
    footer,
}: {
    title: string;
    description?: string;
    children: ReactNode;
    footer?: ReactNode;
}) {
    return (
        <main className="flex min-h-screen items-center justify-center bg-kumo-canvas px-5 py-12 text-kumo-strong">
            <div className="w-full max-w-[380px]">
                <AuthBrand />

                <div className="rounded-lg bg-kumo-base p-6 shadow-xs ring ring-kumo-line sm:p-7">
                    <h1 className="text-[20px] font-semibold tracking-tight">{title}</h1>
                    {description && <p className="mt-1.5 text-sm leading-relaxed text-kumo-subtle">{description}</p>}
                    <div className="mt-6">{children}</div>
                </div>

                {footer && <p className="mt-6 text-center text-sm text-kumo-subtle">{footer}</p>}
            </div>
        </main>
    );
}
