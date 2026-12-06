import { Head, Link, useForm } from '@inertiajs/react';
import { useState } from 'react';

import {
    AuthDivider,
    AuthField,
    AuthFooter,
    AuthFormBody,
    AuthNotice,
    AuthPage,
    AuthPasswordField,
    AuthRememberRow,
    AuthSubmit,
    FOOTER_LINK_CLASS,
} from '../../components/auth-page';
import { GitHubMark, GoogleMark, LockMark } from '../../components/oauth-marks';

interface Props {
    status?: string | null;
    oauth_providers?: string[];
}

/** The 40px provider button: a transparent pill on a hairline, the way the
 * Cloudflare sign-in draws them, so the canvas shows through and only the
 * border and label carry the affordance. Hover adds a faint wash, not a fill. */
const PROVIDER_CLASS = [
    'flex h-10 items-center justify-center gap-2 rounded-lg border border-[#2a2d2a]',
    'bg-transparent text-[13px] font-medium text-[#e7e9e4]',
    'transition-[background-color,border-color,color,transform] duration-[160ms]',
    'hover:border-[#3e443e] hover:bg-white/5 active:scale-[0.99]',
    'focus-visible:outline-2 focus-visible:outline-offset-[2px] focus-visible:outline-[var(--color-kumo-brand)]',
    'disabled:cursor-not-allowed disabled:border-[#2a2d2a] disabled:bg-transparent disabled:text-[#8b918a]',
].join(' ');

/**
 * The sign-in screen from the Next.js console, rebuilt on the Control Plane's
 * own `/login` route. Every colour, size, and spacing value is the one the old
 * page shipped; the form still posts with an Inertia form, so no client-side
 * auth SDK sits in between.
 *
 * A provider is only offered when the server reports it as configured: an
 * unconfigured one renders the same button disabled, never a live control that
 * cannot finish what it promises.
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
    const googleReady = oauth_providers.includes('google');
    const githubReady = oauth_providers.includes('github');

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        post('/login', {
            onFinish: () => reset('password'),
        });
    };

    return (
        <>
            <Head title="Masuk · Stealth Hosting" />

            <AuthPage headline="Masuk ke Stealth" contentId="login-content">
                <div className="mt-6 grid grid-cols-2 gap-2.5">
                    {googleReady ? (
                        <a href="/auth/google" className={PROVIDER_CLASS}>
                            <GoogleMark className="h-4 w-4" />
                            Google
                        </a>
                    ) : (
                        <button type="button" className={PROVIDER_CLASS} disabled>
                            <GoogleMark className="h-4 w-4" />
                            Google
                        </button>
                    )}
                    {githubReady ? (
                        <a href="/auth/github" className={PROVIDER_CLASS}>
                            <GitHubMark className="h-4 w-4" />
                            GitHub
                        </a>
                    ) : (
                        <button type="button" className={PROVIDER_CLASS} disabled>
                            <GitHubMark className="h-4 w-4" />
                            GitHub
                        </button>
                    )}
                </div>

                <button type="button" className={`${PROVIDER_CLASS} mt-2.5 w-full`} disabled>
                    <LockMark className="h-3.5 w-3.5" />
                    Lanjutkan dengan SSO
                </button>

                <AuthNotice message={notice} />

                <AuthDivider />

                <AuthFormBody onSubmit={submit}>
                    <AuthField
                        id="email"
                        label="Email"
                        input={{
                            type: 'email',
                            autoComplete: 'email',
                            autoFocus: true,
                            value: data.email,
                            onChange: (event) => setData('email', event.target.value),
                            required: true,
                            disabled: processing,
                        }}
                    />

                    <AuthPasswordField
                        id="password"
                        label="Kata sandi"
                        reveal={showPassword}
                        onToggle={() => setShowPassword((visible) => !visible)}
                        input={{
                            autoComplete: 'current-password',
                            value: data.password,
                            onChange: (event) => setData('password', event.target.value),
                            required: true,
                            disabled: processing,
                        }}
                    />

                    <AuthRememberRow
                        checked={rememberEmail}
                        onChange={(checked) => {
                            setRememberEmail(checked);
                            setData('remember', checked);
                        }}
                        disabled={processing}
                        label="Ingat saya di perangkat ini"
                    />

                    {/* `justify-center` is the fix, not decoration: Kumo's Button only
                        sets `items-center`, so a full-width button leaves its label
                        hugging the left edge instead of centring it. */}
                    <AuthSubmit processing={processing} idle="Masuk" busy="Memproses…" />
                </AuthFormBody>

                <AuthFooter>
                    <p className="mx-0 mb-0">
                        Baru di Stealth?{' '}
                        <Link href="/register" className={FOOTER_LINK_CLASS}>
                            Daftar
                        </Link>
                    </p>
                    <p className="mx-0 mb-0">
                        Lupa kata sandi?{' '}
                        <Link href="/forgot-password" className={FOOTER_LINK_CLASS}>
                            Atur ulang
                        </Link>
                    </p>
                </AuthFooter>
            </AuthPage>
        </>
    );
}
