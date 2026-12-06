import { Button } from '@cloudflare/kumo';
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';

import { CheckMark, EyeMark } from './oauth-marks';

/**
 * The sign-in screen's own skin, shared by Daftar and Atur ulang so the three
 * auth pages read as one design instead of three. Every value is one the
 * Next.js console shipped (graphite ramp `#0d0e0e` → `#141615`, hairline
 * `#2a2d2a`, ink `#f6f7f4`); nothing here is a new colour.
 */

const FIELD_CLASS = [
    'block h-[36px] w-full rounded-[8px] border border-[#2a2d2a] bg-[#141615] px-3',
    'text-[13px] text-[#f6f7f4] outline-none',
    'transition-[border-color,box-shadow] duration-[160ms]',
    'placeholder:text-[#8b918a]',
    'focus:border-kumo-brand focus:shadow-[0_0_0_3px_color-mix(in_oklch,var(--color-kumo-brand)_18%,transparent)]',
].join(' ');

const LABEL_CLASS = 'block text-[13.5px] leading-[16px] font-medium text-[#e7e9e4]';

/** Footer link: ink that turns brand on hover, underline `#3f453f` at 2px. */
export const FOOTER_LINK_CLASS = [
    'font-medium text-[#e7e9e4]! [text-decoration-color:#3f453f]! [text-underline-offset:2px]!',
    'hover:text-[var(--color-kumo-brand)]! hover:[text-decoration-color:var(--color-kumo-brand)]!',
].join(' ');

/** The console's skip link: off-screen until it takes focus. */
const SKIP_LINK_CLASS = [
    'fixed top-[16px] left-[16px] z-[10] translate-y-[-200%] rounded-[8px]',
    'bg-[#eaeaea] px-[12px] py-[8px] text-[#0d0e0e] focus:translate-y-0',
    'focus-visible:outline-2 focus-visible:outline-offset-[2px] focus-visible:outline-[var(--color-kumo-brand)]',
].join(' ');

/** The 32px eye button in the field's right padding. */
const EYE_BUTTON_CLASS = [
    'absolute top-1/2 right-[6px] flex h-[32px] w-[32px] -translate-y-1/2 items-center justify-center',
    'rounded-[8px] border-0 bg-transparent text-[#8b918a] hover:text-[#e7e9e4]',
    'focus-visible:outline-2 focus-visible:outline-offset-[2px] focus-visible:outline-[var(--color-kumo-brand)]',
    'disabled:cursor-not-allowed',
].join(' ');

/**
 * The page frame: canvas fill, 364px column, cat mark, centred title, and the
 * narrow-screen padding the old layout applied under 480px.
 */
export function AuthPage({
    headline,
    contentId,
    children,
}: {
    headline: string;
    contentId: string;
    children: ReactNode;
}) {
    return (
        <main className="flex min-h-[100dvh] flex-col items-center bg-[#0d0e0e] px-[16px] py-[56px] font-[Geist,Inter,ui-sans-serif,system-ui,sans-serif] text-[#e7e9e4] max-[480px]:pt-[40px] max-[480px]:pb-[40px]">
            <a href={`#${contentId}`} className={SKIP_LINK_CLASS}>
                Lewati ke konten
            </a>

            <div id={contentId} className="m-auto w-[min(100%,364px)]">
                <div className="mx-auto mt-0 mb-[24px] flex h-[56px] w-[56px] justify-center">
                    <img
                        src="/stealth-cat.png"
                        alt="Stealth"
                        width={56}
                        height={56}
                        className="h-[56px] w-[56px] object-contain"
                    />
                </div>

                <h1 className="m-0 text-center text-[24px] leading-[32px] font-semibold tracking-[-0.01em] text-[#f6f7f4]">
                    {headline}
                </h1>

                {children}
            </div>
        </main>
    );
}

/** The 12px message under a field: errors in ink, hints in muted. */
function FieldNote({ id, error, hint }: { id: string; error?: string; hint?: string }) {
    if (!error && !hint) return null;
    return (
        <p
            id={`${id}-${error ? 'error' : 'hint'}`}
            className={`m-0 text-[12px] leading-[16px] ${error ? 'text-[#f6f7f4]' : 'text-[#8b918a]'}`}
        >
            {error ?? hint}
        </p>
    );
}

/** A labelled field, spaced like the sign-in form (7px gap). */
export function AuthField({
    id,
    label,
    error,
    hint,
    input,
}: {
    id: string;
    label: string;
    error?: string;
    hint?: string;
    input: InputHTMLAttributes<HTMLInputElement>;
}) {
    return (
        <div className="grid gap-[7px]">
            <label htmlFor={id} className={LABEL_CLASS}>
                {label}
            </label>
            <input
                id={id}
                name={id}
                aria-invalid={error ? true : undefined}
                aria-describedby={error || hint ? `${id}-${error ? 'error' : 'hint'}` : undefined}
                className={FIELD_CLASS}
                {...input}
            />
            <FieldNote id={id} error={error} hint={hint} />
        </div>
    );
}

/**
 * Password input with the console's eye toggle. The page owns the `reveal`
 * flag so one form can drive several password fields with one switch.
 */
export function AuthPasswordField({
    id,
    label,
    error,
    reveal,
    onToggle,
    input,
}: {
    id: string;
    label: string;
    error?: string;
    reveal: boolean;
    onToggle: () => void;
    input: InputHTMLAttributes<HTMLInputElement>;
}) {
    return (
        <div className="grid gap-[7px]">
            <label htmlFor={id} className={LABEL_CLASS}>
                {label}
            </label>
            <div className="relative">
                <input
                    id={id}
                    name={id}
                    type={reveal ? 'text' : 'password'}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    className={`${FIELD_CLASS} pr-[44px]`}
                    {...input}
                />
                <button
                    type="button"
                    className={EYE_BUTTON_CLASS}
                    onClick={onToggle}
                    aria-label={reveal ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                    aria-pressed={reveal}
                    disabled={input.disabled}
                >
                    <EyeMark hidden={reveal} className="h-[14px] w-[14px]" />
                </button>
            </div>
            <FieldNote id={id} error={error} />
        </div>
    );
}

/** The 40px brand submit button, centred because Kumo's Button only centres rows. */
export function AuthSubmit({ processing, idle, busy }: { processing: boolean; idle: string; busy: string }) {
    return (
        <Button variant="primary" size="lg" type="submit" className="mt-1 w-full justify-center" disabled={processing}>
            {processing ? busy : idle}
        </Button>
    );
}

/** "atau" divider between the provider buttons and the form. */
export function AuthDivider() {
    return (
        <div className="mx-0 my-[20px] flex items-center gap-[12px] text-[12px] text-[#8b918a]" aria-hidden="true">
            <span className="h-px flex-1 bg-[#2a2d2a]" />
            atau
            <span className="h-px flex-1 bg-[#2a2d2a]" />
        </div>
    );
}

/** The status message the server flashes back, styled as the console's notice.
 * The live region stays mounted even when empty so a message that arrives
 * after navigation is still announced; an empty one is only `sr-only`. */
export function AuthNotice({ message }: { message: string }) {
    return (
        <p
            className={
                message
                    ? 'mt-3 rounded-[8px] border border-[#2a2d2a] bg-[#1c1f1d] px-3 py-2 text-[12.5px] leading-[1.5] text-[#e7e9e4]'
                    : 'sr-only'
            }
            role="status"
            aria-live="polite"
        >
            {message}
        </p>
    );
}

/** Centred footer paragraph(s) under the form. */
export function AuthFooter({ children }: { children: ReactNode }) {
    return <div className="mt-[20px] grid gap-1 text-center text-[13px] leading-[20px] text-[#8b918a]">{children}</div>;
}

/** "Keep me signed in": 18px brand box with a white tick over a hidden checkbox. */
export function AuthRememberRow({
    checked,
    onChange,
    disabled,
    label,
}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled?: boolean;
    label: string;
}) {
    return (
        <label className="mt-[2px] flex cursor-pointer items-center gap-[10px] text-[13.5px] leading-[16px] text-[#e7e9e4] select-none">
            <input
                className="sr-only"
                type="checkbox"
                name="remember"
                checked={checked}
                onChange={(event) => onChange(event.target.checked)}
                disabled={disabled}
            />
            <span
                className={`flex h-[18px] w-[18px] flex-none items-center justify-center rounded-[5px] border ${
                    checked ? 'border-kumo-brand bg-kumo-brand' : 'border-[#2a2d2a] bg-transparent'
                }`}
                aria-hidden="true"
            >
                {checked && <CheckMark className="h-[13px] w-[13px] text-white" />}
            </span>
            {label}
        </label>
    );
}

/** The form shell: 18px row gap and a real submit event. */
export function AuthFormBody({
    onSubmit,
    className = '',
    children,
}: {
    onSubmit: (event: FormEvent<HTMLFormElement>) => void;
    className?: string;
    children: ReactNode;
}) {
    return (
        <form className={`grid gap-[18px] ${className}`} onSubmit={onSubmit} noValidate>
            {children}
        </form>
    );
}
