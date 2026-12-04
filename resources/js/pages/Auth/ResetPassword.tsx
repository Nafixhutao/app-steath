import { Form, Head } from '@inertiajs/react';

interface Props {
    token: string;
    email: string;
}

export default function ResetPassword({ token, email }: Props) {
    return (
        <>
            <Head title="Password baru" />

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
                            <p className="text-[12px] text-zinc-500">Atur ulang password</p>
                        </div>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-6 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] backdrop-blur">
                        <h1 className="text-[17px] font-semibold tracking-tight">Password baru</h1>
                        <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
                            Tautan ini berlaku sekali dan kedaluwarsa dalam 60 menit.
                        </p>

                        <Form action="/reset-password" method="post" className="mt-5 space-y-4">
                            {({ errors, processing }) => (
                                <>
                                    <input type="hidden" name="token" value={token} />

                                    <label className="block">
                                        <span className="mb-1.5 block text-[11.5px] font-medium tracking-wide text-zinc-400 uppercase">
                                            Email
                                        </span>
                                        <input
                                            type="email"
                                            name="email"
                                            readOnly
                                            autoComplete="username"
                                            defaultValue={email}
                                            className="w-full cursor-not-allowed rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-[13.5px] text-zinc-400 outline-none"
                                        />
                                        {errors.email && (
                                            <span className="mt-1.5 block text-[12px] text-red-400">
                                                {errors.email}
                                            </span>
                                        )}
                                    </label>

                                    <label className="block">
                                        <span className="mb-1.5 block text-[11.5px] font-medium tracking-wide text-zinc-400 uppercase">
                                            Password baru
                                        </span>
                                        <input
                                            type="password"
                                            name="password"
                                            required
                                            autoFocus
                                            autoComplete="new-password"
                                            className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2.5 text-[13.5px] text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-[#f6821f]/60 focus:ring-2 focus:ring-[#f6821f]/15"
                                        />
                                        {errors.password && (
                                            <span className="mt-1.5 block text-[12px] text-red-400">
                                                {errors.password}
                                            </span>
                                        )}
                                    </label>

                                    <label className="block">
                                        <span className="mb-1.5 block text-[11.5px] font-medium tracking-wide text-zinc-400 uppercase">
                                            Ulangi password
                                        </span>
                                        <input
                                            type="password"
                                            name="password_confirmation"
                                            required
                                            autoComplete="new-password"
                                            className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2.5 text-[13.5px] text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-[#f6821f]/60 focus:ring-2 focus:ring-[#f6821f]/15"
                                        />
                                    </label>

                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="w-full rounded-lg bg-[#f6821f] px-4 py-2.5 text-[13.5px] font-semibold text-black transition hover:bg-[#ff9137] disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        {processing ? 'Menyimpan…' : 'Simpan password'}
                                    </button>
                                </>
                            )}
                        </Form>
                    </div>
                </div>
            </main>
        </>
    );
}
