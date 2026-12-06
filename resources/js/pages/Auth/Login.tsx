import { Button } from '@cloudflare/kumo';
import { Head, Link, useForm } from '@inertiajs/react';
import { useState } from 'react';

interface Props {
    status?: string | null;
    oauth_providers?: string[];
}

/**
 * Markas social provider, drawn as the marketing page draws them. The Next.js
 * console this screen replaces shipped both with their own colours, so the
 * marks keep Google's four-colour G and GitHub's near-white cat.
 */
function GoogleMark() {
    return (
        <svg viewBox="0 0 24 24" className="h-[16px] w-[16px] flex-none" aria-hidden="true">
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

function GitHubMark() {
    return (
        <svg viewBox="0 0 24 24" className="h-[16px] w-[16px] flex-none fill-[#eaeaea]" aria-hidden="true">
            <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.72-1.54-2.55-.29-5.23-1.28-5.23-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.19-1.49 3.15-1.18 3.15-1.18.62 1.59.23 2.76.11 3.05.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.25 5.67.41.35.77 1.05.77 2.12 0 1.53-.01 2.76-.01 3.14 0 .3.2.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
        </svg>
    );
}

function LockMark() {
    return (
        <svg
            viewBox="0 0 24 24"
            className="h-[14px] w-[14px] flex-none fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:2]"
            aria-hidden="true"
        >
            <rect x="4" y="10" width="16" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
        </svg>
    );
}

function EyeMark({ hidden = false }: { hidden?: boolean }) {
    return (
        <svg
            viewBox="0 0 24 24"
            className="h-[14px] w-[14px] flex-none fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:2]"
            aria-hidden="true"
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

function CheckMark() {
    return (
        <svg
            viewBox="0 0 24 24"
            className="h-[13px] w-[13px] fill-none stroke-white [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:3]"
            aria-hidden="true"
        >
            <path d="m5 12 4 4L19 6" />
        </svg>
    );
}

/** The 40px provider button: hairline border on the raised surface, hover lifts
 * both the border and the fill. Mongo--graphite ramp, no hue. */
const providerButtonClass = [
    'flex h-[40px] items-center justify-center gap-[8px] rounded-[8px] border border-[#2a2d2a]',
    'bg-[#141615] text-[13px] font-medium text-[#e7e9e4]',
    'transition-[background-color,border-color,color,transform] duration-[160ms]',
    'hover:border-[#3e443e] hover:bg-[#1c1f1d] active:scale-[0.99]',
    'focus-visible:outline-2 focus-visible:outline-offset-[2px] focus-visible:outline-[var(--color-kumo-brand)]',
    'disabled:cursor-not-allowed disabled:border-[#2a2d2a] disabled:bg-[#141615] disabled:text-[#8b918a]',
].join(' ');

/** The field skin from the old console: 36px tall, surface fill, hairline
 * border, and a 3px green focus ring at 14% opacity. */
const inputClass = [
    'block h-[36px] w-full rounded-[8px] border border-[#2a2d2a] bg-[#141615] px-3',
    'text-[13px] text-[#f6f7f4] outline-none',
    'transition-[border-color,box-shadow] duration-[160ms]',
    'placeholder:text-[#8b918a]',
    'focus:border-kumo-brand focus:shadow-[0_0_0_3px_color-mix(in_oklch,var(--color-kumo-brand)_18%,transparent)]',
].join(' ');

/**
 * The sign-in screen from the Next.js console, rebuilt on the Control Plane's
 * own `/login` route. Every colour, size, and spacing value is the one the old
 * page shipped; the form still posts with an Inertia form, so no client-side
 * auth SDK sits in between.
 */
export default function Login({ status, oauth_providers = [] }: Props) {
    const [showPassword, setShowPassword] = useState(false);
    const [rememberEmail, setRememberEmail] = useState(true);
    const { data, setData, post, processing, errors, reset } = useForm({
        email: '',
        password: '',
        remember: true,
    });

    const notice = status ?? errors.email ?? errors.password ?? '';

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        post('/login', {
            onFinish: () => reset('password'),
        });
    };

    return (
        <>
            <Head title="Masuk · Stealth Hosting" />

            <main className="flex min-h-[100dvh] flex-col items-center bg-[#0d0e0e] px-[16px] py-[56px] font-[Geist,Inter,ui-sans-serif,system-ui,sans-serif] text-[#e7e9e4] max-[480px]:pt-[40px] max-[480px]:pb-[40px]">
                <a
                    href="#login-content"
                    className="fixed top-[16px] left-[16px] z-[10] translate-y-[-200%] rounded-[8px] bg-[#eaeaea] px-[12px] py-[8px] text-[#0d0e0e] focus:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-[2px] focus-visible:outline-[var(--color-kumo-brand)]"
                >
                    Lewati ke konten
                </a>

                <div id="login-content" className="m-auto w-[min(100%,364px)]">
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
                        Masuk ke Stealth
                    </h1>

                    <div className="mt-[24px] grid grid-cols-2 gap-[10px]">
                        <button
                            type="button"
                            className={providerButtonClass}
                            disabled={!oauth_providers.includes('google')}
                            onClick={() => (window.location.href = '/auth/google')}
                        >
                            <GoogleMark />
                            Google
                            {!oauth_providers.includes('google') && (
                                <span className="text-[11px] text-[#8b918a]">Segera hadir</span>
                            )}
                        </button>
                        <button
                            type="button"
                            className={providerButtonClass}
                            disabled={!oauth_providers.includes('github')}
                            onClick={() => (window.location.href = '/auth/github')}
                        >
                            <GitHubMark />
                            GitHub
                            {!oauth_providers.includes('github') && (
                                <span className="text-[11px] text-[#8b918a]">Segera hadir</span>
                            )}
                        </button>
                    </div>

                    <button type="button" className={`${providerButtonClass} mt-[10px] w-full`} disabled>
                        <LockMark />
                        Lanjutkan dengan SSO
                        <span className="text-[11px] text-[#8b918a]">Segera hadir</span>
                    </button>

                    <p
                        className={
                            notice
                                ? 'mt-3 rounded-[8px] border border-[#2a2d2a] bg-[#1c1f1d] px-3 py-2 text-[12.5px] leading-[1.5] text-[#e7e9e4]'
                                : 'sr-only'
                        }
                        role="status"
                        aria-live="polite"
                    >
                        {notice}
                    </p>

                    <div
                        className="mx-0 my-[20px] flex items-center gap-[12px] text-[12px] text-[#8b918a]"
                        aria-hidden="true"
                    >
                        <span className="h-px flex-1 bg-[#2a2d2a]" />
                        atau
                        <span className="h-px flex-1 bg-[#2a2d2a]" />
                    </div>

                    <form className="grid gap-[18px]" onSubmit={submit} noValidate>
                        <div className="grid gap-[7px]">
                            <label
                                htmlFor="email"
                                className="block text-[13.5px] leading-[16px] font-medium text-[#e7e9e4]"
                            >
                                Email
                            </label>
                            <input
                                id="email"
                                type="email"
                                autoComplete="email"
                                name="email"
                                value={data.email}
                                onChange={(event) => setData('email', event.target.value)}
                                required
                                disabled={processing}
                                className={inputClass}
                            />
                        </div>

                        <div className="grid gap-[7px]">
                            <label
                                htmlFor="password"
                                className="block text-[13.5px] leading-[16px] font-medium text-[#e7e9e4]"
                            >
                                Kata sandi
                            </label>
                            <div className="relative">
                                <input
                                    id="password"
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="current-password"
                                    name="password"
                                    value={data.password}
                                    onChange={(event) => setData('password', event.target.value)}
                                    required
                                    disabled={processing}
                                    className={`${inputClass} pr-[44px]`}
                                />
                                <button
                                    type="button"
                                    className="absolute top-1/2 right-[6px] flex h-[32px] w-[32px] -translate-y-1/2 items-center justify-center rounded-[8px] border-0 bg-transparent text-[#8b918a] hover:text-[#e7e9e4] focus-visible:outline-2 focus-visible:outline-offset-[2px] focus-visible:outline-[var(--color-kumo-brand)] disabled:cursor-not-allowed"
                                    onClick={() => setShowPassword((visible) => !visible)}
                                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                                    aria-pressed={showPassword}
                                    disabled={processing}
                                >
                                    <EyeMark hidden={showPassword} />
                                </button>
                            </div>
                        </div>

                        <label className="mt-[2px] flex cursor-pointer items-center gap-[10px] text-[13.5px] leading-[16px] text-[#e7e9e4] select-none">
                            <input
                                className="sr-only"
                                type="checkbox"
                                name="remember"
                                checked={rememberEmail}
                                onChange={(event) => {
                                    setRememberEmail(event.target.checked);
                                    setData('remember', event.target.checked);
                                }}
                                disabled={processing}
                            />
                            <span
                                className={`flex h-[18px] w-[18px] flex-none items-center justify-center rounded-[5px] border ${
                                    rememberEmail
                                        ? 'border-kumo-brand bg-kumo-brand'
                                        : 'border-[#2a2d2a] bg-transparent'
                                }`}
                                aria-hidden="true"
                            >
                                {rememberEmail && <CheckMark />}
                            </span>
                            Ingat saya di perangkat ini
                        </label>

                        {/* `justify-center` is the fix, not decoration: Kumo's Button only
                            sets `items-center`, so a full-width button leaves its label
                            hugging the left edge instead of centring it. */}
                        <Button
                            variant="primary"
                            size="lg"
                            type="submit"
                            className="mt-1 w-full justify-center"
                            disabled={processing}
                        >
                            {processing ? 'Memproses…' : 'Masuk'}
                        </Button>
                    </form>

                    <p className="mx-0 mt-[20px] mb-0 text-center text-[13px] leading-[20px] text-[#8b918a]">
                        Baru di Stealth?{' '}
                        <Link
                            href="/register"
                            className="font-medium text-[#e7e9e4]! [text-decoration-color:#3f453f]! [text-underline-offset:2px]! hover:text-[var(--color-kumo-brand)]! hover:[text-decoration-color:var(--color-kumo-brand)]!"
                        >
                            Daftar
                        </Link>
                    </p>
                    <p className="mx-0 mt-1 mb-0 text-center text-[13px] leading-[20px] text-[#8b918a]">
                        Lupa kata sandi?{' '}
                        <Link
                            href="/forgot-password"
                            className="font-medium text-[#e7e9e4]! [text-decoration-color:#3f453f]! [text-underline-offset:2px]! hover:text-[var(--color-kumo-brand)]! hover:[text-decoration-color:var(--color-kumo-brand)]!"
                        >
                            Atur ulang
                        </Link>
                    </p>
                </div>
            </main>
        </>
    );
}
