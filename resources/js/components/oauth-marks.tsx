import type { SVGProps } from 'react';

/**
 * The marks the auth screens draw: provider logos and the small glyphs used by
 * the password toggle and the "remember me" box.
 *
 * Every mark accepts `className` so the caller owns its size and colour; the
 * monochrome ones paint with `currentColor` instead of a baked-in value.
 *
 * `GoogleMark` is the exception on purpose: Google's mark is four colours on
 * white, and flattening it to `currentColor` would misdraw the brand. It keeps
 * its official palette and takes only sizing/positioning from the caller.
 */

const base = (className?: string) => `flex-none ${className ?? ''}`.trim();

export function GoogleMark({ className, ...props }: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" className={base(className)} aria-hidden="true" {...props}>
            <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.57 5.57 0 0 1-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
            />
            <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A11.99 11.99 0 0 0 12 24z"
            />
            <path
                fill="#FBBC05"
                d="M5.27 14.29A7.16 7.16 0 0 1 4.89 12c0-.8.14-1.57.38-2.29V6.62H1.29a11.99 11.99 0 0 0 0 10.76l3.98-3.09z"
            />
            <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z"
            />
        </svg>
    );
}

export function GitHubMark({ className, ...props }: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" className={base(className)} fill="currentColor" aria-hidden="true" {...props}>
            <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.72-1.54-2.55-.29-5.23-1.28-5.23-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.19-1.49 3.15-1.18 3.15-1.18.62 1.59.23 2.76.11 3.05.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.25 5.67.41.35.77 1.05.77 2.12 0 1.53-.01 2.76-.01 3.14 0 .3.2.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
        </svg>
    );
}

/** The padlock on the SSO button: a 2px stroked outline. */
export function LockMark({ className, ...props }: SVGProps<SVGSVGElement>) {
    return (
        <svg
            viewBox="0 0 24 24"
            className={base(className)}
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            aria-hidden="true"
            {...props}
        >
            <rect x="4" y="10" width="16" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
        </svg>
    );
}

/** The password reveal toggle; `hidden` draws the struck-through eye. */
export function EyeMark({ hidden = false, className, ...props }: SVGProps<SVGSVGElement> & { hidden?: boolean }) {
    return (
        <svg
            viewBox="0 0 24 24"
            className={base(className)}
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            aria-hidden="true"
            {...props}
        >
            {hidden ? (
                <>
                    <path d="m3 3 18 18" />
                    <path d="M10.6 10.7a2 2 0 0 0 2.7 2.7" />
                    <path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c5 0 8.8 4 10 8-.4 1.3-1.2 2.7-2.3 3.8M6.2 6.2C4.5 7.4 3 9.5 2 12c1.2 4 5 8 10 8 1.7 0 3.2-.4 4.5-1.1" />
                </>
            ) : (
                <>
                    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                    <circle cx="12" cy="12" r="2.5" />
                </>
            )}
        </svg>
    );
}

/** The tick inside the checked "remember me" box; white on the brand fill. */
export function CheckMark({ className, ...props }: SVGProps<SVGSVGElement>) {
    return (
        <svg
            viewBox="0 0 24 24"
            className={base(className)}
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={3}
            aria-hidden="true"
            {...props}
        >
            <path d="m5 12 4 4L19 6" />
        </svg>
    );
}
