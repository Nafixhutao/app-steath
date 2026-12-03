import { Form, Head, Link } from '@inertiajs/react';
import type { InputHTMLAttributes } from 'react';

export default function Register() {
    return (
        <>
            <Head title="Daftar" />

            <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#08090a] px-6 py-12 text-zinc-100">
                <div
                    className="pointer-events-none absolute inset-0 opacity-70"
                    style={{
                        backgroundImage: 'radial-gradient(60% 50% at 50% 0%, rgba(246,130,31,0.14), transparent 70%)',
                    }}
                />

                <div className="relative w-full max-w-[360px]">
                    <div className="mb-8 flex items-center gap-3">
                        <div className="flex size-9 items-center justify-center rounded-lg bg-[#f6821f] text-[15px] font-bold text-black">
                            S
                        </div>
                        <div>
                            <p className="text-[15px] font-semibold tracking-tight">Stealth</p>
                            <p className="text-[12px] text-zinc-500">Buat akun console</p>
                        </div>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-6 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] backdrop-blur">
                        <h1 className="text-[17px] font-semibold tracking-tight">Daftar</h1>
                        <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
                            Organization pribadi dibuat otomatis oleh trigger database saat akun masuk.
                        </p>

                        <Form action="/register" method="post" className="mt-5 space-y-4">
                            {({ errors, processing }) => (
                                <>
                                    <Field
                                        label="Nama pengguna"
                                        name="username"
                                        type="text"
                                        autoComplete="username"
                                        placeholder="namakamu"
                                        error={errors.username}
                                    />
                                    <Field
                                        label="Email"
                                        name="email"
                                        type="email"
                                        autoComplete="email"
                                        placeholder="kamu@domain.com"
                                        error={errors.email}
                                    />
                                    <Field
                                        label="Password"
                                        name="password"
                                        type="password"
                                        autoComplete="new-password"
                                        placeholder="••••••••"
                                        error={errors.password}
                                    />
                                    <Field
                                        label="Ulangi password"
                                        name="password_confirmation"
                                        type="password"
                                        autoComplete="new-password"
                                        placeholder="••••••••"
                                    />

                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="w-full rounded-lg bg-[#f6821f] px-4 py-2.5 text-[13.5px] font-semibold text-black transition hover:bg-[#ff9137] disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        {processing ? 'Membuat akun…' : 'Daftar'}
                                    </button>
                                </>
                            )}
                        </Form>
                    </div>

                    <p className="mt-5 text-center text-[11.5px] text-zinc-600">
                        Sudah punya akun?{' '}
                        <Link href="/login" className="text-[#f9a45c] hover:underline">
                            Masuk
                        </Link>
                    </p>
                </div>
            </main>
        </>
    );
}

function Field({
    label,
    name,
    error,
    ...input
}: {
    label: string;
    name: string;
    error?: string;
} & InputHTMLAttributes<HTMLInputElement>) {
    return (
        <label className="block">
            <span className="mb-1.5 block text-[11.5px] font-medium tracking-wide text-zinc-400 uppercase">
                {label}
            </span>
            <input
                {...input}
                name={name}
                required
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2.5 text-[13.5px] text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-[#f6821f]/60 focus:ring-2 focus:ring-[#f6821f]/15"
            />
            {error && <span className="mt-1.5 block text-[12px] text-red-400">{error}</span>}
        </label>
    );
}
