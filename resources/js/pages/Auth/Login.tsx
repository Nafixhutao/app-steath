import { Banner, InputGroup } from '@cloudflare/kumo';
import { Head, Link, useForm } from '@inertiajs/react';
import { Eye, EyeSlash } from '@phosphor-icons/react';
import { useState } from 'react';

import { AuthBrand, authInputClass, authLinkClass } from '../../components/auth-layout';
import { Button, Field } from '../../components/ui';

interface Props {
    status?: string | null;
    oauth_providers?: string[];
}

const providerLabels: Record<string, string> = {
    google: 'Lanjutkan dengan Google',
    github: 'Lanjutkan dengan GitHub',
};

/**
 * The sign-in form posts to the Control Plane's own `/login` route with an
 * Inertia form, the same contract the Rust tests exercise — no client-side auth
 * SDK in between.
 */
export default function Login({ status, oauth_providers = [] }: Props) {
    const [showPassword, setShowPassword] = useState(false);
    const { data, setData, post, processing, errors, reset } = useForm({
        email: '',
        password: '',
    });

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        post('/login', {
            onFinish: () => reset('password'),
        });
    };

    return (
        <>
            <Head title="Masuk · Stealth" />

            <main className="flex min-h-screen items-center justify-center bg-kumo-canvas px-5 py-12 text-kumo-strong">
                <div className="w-full max-w-[380px]">
                    <AuthBrand />

                    <div className="rounded-lg bg-kumo-base p-6 shadow-xs ring ring-kumo-line sm:p-7">
                        <h1 className="text-[20px] font-semibold tracking-tight">Masuk</h1>
                        <p className="mt-1.5 text-sm leading-relaxed text-kumo-subtle">
                            Kelola Project, Service, dan Deployment Anda.
                        </p>

                        {status && <Banner className="mt-4" size="sm" variant="default" description={status} />}

                        <form onSubmit={submit} className="mt-6 space-y-4">
                            <Field label="Email" error={errors.email}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="email"
                                        name="email"
                                        value={data.email}
                                        onChange={(event) => setData('email', event.target.value)}
                                        required
                                        autoFocus
                                        autoComplete="username"
                                        placeholder="kamu@domain.com"
                                        className={authInputClass}
                                    />
                                )}
                            </Field>

                            <InputGroup
                                size="lg"
                                label="Password"
                                error={errors.password ? { message: errors.password, match: true } : undefined}
                            >
                                <InputGroup.Input
                                    type={showPassword ? 'text' : 'password'}
                                    name="password"
                                    value={data.password}
                                    onChange={(event) => setData('password', event.target.value)}
                                    required
                                    autoComplete="current-password"
                                    placeholder="••••••••"
                                />
                                <InputGroup.Addon align="end">
                                    <InputGroup.Button
                                        shape="square"
                                        icon={showPassword ? EyeSlash : Eye}
                                        aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                                        onClick={() => setShowPassword((value) => !value)}
                                    />
                                </InputGroup.Addon>
                            </InputGroup>

                            <Button variant="primary" size="lg" type="submit" className="w-full" disabled={processing}>
                                {processing ? 'Memeriksa…' : 'Masuk'}
                            </Button>
                        </form>

                        {oauth_providers.length > 0 && (
                            <div className="mt-5 space-y-2.5 border-t border-kumo-hairline pt-4">
                                {oauth_providers.map((provider) => (
                                    <a
                                        key={provider}
                                        href={`/auth/${provider}`}
                                        className="flex h-10 w-full items-center justify-center rounded-md border border-kumo-line bg-kumo-elevated px-4 text-sm font-medium text-kumo-strong no-underline transition hover:bg-kumo-fill"
                                    >
                                        {providerLabels[provider] ?? `Lanjutkan dengan ${provider}`}
                                    </a>
                                ))}
                            </div>
                        )}

                        <div className="mt-5 flex items-center justify-between text-sm">
                            <Link href="/forgot-password" className={authLinkClass}>
                                Lupa password?
                            </Link>
                            <div className="flex items-center gap-4">
                                <Link href="/status" className={authLinkClass}>
                                    Status
                                </Link>
                                <Link href="/register" className={authLinkClass}>
                                    Daftar
                                </Link>
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </>
    );
}
