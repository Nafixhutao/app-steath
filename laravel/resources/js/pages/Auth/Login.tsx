import { Form, Head, Link } from '@inertiajs/react';
import { useState } from 'react';

export default function Login() {
    const [showPassword, setShowPassword] = useState(false);

    return (
        <>
            <Head title="Masuk · Stealth Hosting" />

            <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#08090a] px-5 py-12 text-zinc-100">
                <div
                    className="pointer-events-none absolute inset-0 opacity-80"
                    style={{
                        backgroundImage: 'radial-gradient(55% 45% at 50% 0%, rgba(246,130,31,0.12), transparent 70%)',
                    }}
                />
                <div
                    className="pointer-events-none absolute inset-0 opacity-[0.035]"
                    style={{
                        backgroundImage:
                            'linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)',
                        backgroundSize: '44px 44px',
                        maskImage: 'radial-gradient(60% 50% at 50% 40%, #000, transparent)',
                    }}
                />

                <div className="relative w-full max-w-[380px]">
                    <div className="mb-9 flex items-center justify-center gap-2.5">
                        <div className="flex size-8 items-center justify-center rounded-md bg-[#f6821f] text-[14px] font-bold text-black">
                            S
                        </div>
                        <span className="text-[15px] font-semibold tracking-tight">Stealth Hosting</span>
                    </div>

                    <div className="rounded-2xl border border-white/10 bg-[#0d0e10]/90 p-7 shadow-[0_24px_70px_-32px_rgba(0,0,0,0.95)] backdrop-blur">
                        <h1 className="text-[21px] font-semibold tracking-tight">Masuk</h1>
                        <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-500">
                            Kelola project, Service, dan Deployment Anda.
                        </p>

                        <Form action="/login" method="post" className="mt-6 space-y-5">
                            {({ errors, processing }) => (
                                <>
                                    <label className="block">
                                        <span className="mb-2 block text-[12px] font-medium text-zinc-300">Email</span>
                                        <input
                                            type="email"
                                            name="email"
                                            required
                                            autoFocus
                                            autoComplete="email"
                                            aria-invalid={errors.email ? true : undefined}
                                            className="h-11 w-full rounded-lg border border-white/10 bg-black/30 px-3.5 text-[14px] text-zinc-100 outline-none transition placeholder:text-zinc-600 hover:border-white/20 focus:border-[#f6821f]/70 focus:ring-4 focus:ring-[#f6821f]/10"
                                            placeholder="kamu@domain.com"
                                        />
                                        {errors.email && (
                                            <span className="mt-2 block text-[12.5px] text-red-400">
                                                {errors.email}
                                            </span>
                                        )}
                                    </label>

                                    <label className="block">
                                        <span className="mb-2 block text-[12px] font-medium text-zinc-300">
                                            Password
                                        </span>
                                        <span className="relative block">
                                            <input
                                                type={showPassword ? 'text' : 'password'}
                                                name="password"
                                                required
                                                autoComplete="current-password"
                                                aria-invalid={errors.password ? true : undefined}
                                                className="h-11 w-full rounded-lg border border-white/10 bg-black/30 px-3.5 pr-11 text-[14px] text-zinc-100 outline-none transition placeholder:text-zinc-600 hover:border-white/20 focus:border-[#f6821f]/70 focus:ring-4 focus:ring-[#f6821f]/10"
                                                placeholder="••••••••"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword((value) => !value)}
                                                aria-label={
                                                    showPassword ? 'Sembunyikan password' : 'Tampilkan password'
                                                }
                                                className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-zinc-500 transition hover:text-zinc-200 focus-visible:ring-2 focus-visible:ring-[#f6821f]/50 focus-visible:outline-none"
                                            >
                                                <svg
                                                    viewBox="0 0 24 24"
                                                    className="size-4 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.8]"
                                                    aria-hidden="true"
                                                >
                                                    {showPassword ? (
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
                                            </button>
                                        </span>
                                        {errors.password && (
                                            <span className="mt-2 block text-[12.5px] text-red-400">
                                                {errors.password}
                                            </span>
                                        )}
                                    </label>

                                    <div className="flex items-center justify-end">
                                        <Link
                                            href="/forgot-password"
                                            className="text-[12.5px] text-zinc-500 no-underline transition hover:text-[#f9a45c]"
                                        >
                                            Lupa password?
                                        </Link>
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="h-11 w-full cursor-pointer rounded-lg bg-[#f6821f] px-4 text-[14px] font-semibold text-black transition hover:bg-[#ff9137] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        {processing ? 'Memeriksa…' : 'Masuk'}
                                    </button>
                                </>
                            )}
                        </Form>
                    </div>

                    <p className="mt-6 text-center text-[12.5px] text-zinc-500">
                        Belum punya akun?{' '}
                        <Link href="/register" className="font-medium text-[#f9a45c] no-underline hover:underline">
                            Daftar
                        </Link>
                    </p>
                </div>
            </main>
        </>
    );
}
