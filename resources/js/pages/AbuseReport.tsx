import { Form, Head, usePage } from '@inertiajs/react';

const inputClass =
    'h-[38px] w-full rounded-md border border-white/10 bg-black/40 px-3 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]';

export default function AbuseReport() {
    const page = usePage();
    const sent = new URL(page.url, 'https://placeholder').searchParams.get('sent') === '1';

    return (
        <>
            <Head title="Laporkan penyalahgunaan" />

            <main className="flex min-h-[100dvh] items-center justify-center bg-[#0a0b0d] px-4 py-14 text-zinc-100">
                <section className="w-full max-w-[560px] rounded-xl border border-white/10 bg-white/[0.02] p-7">
                    <h1 className="text-[22px] font-semibold tracking-tight">Laporkan penyalahgunaan</h1>
                    <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">
                        Laporkan Service yang mungkin melanggar aturan platform. Sertakan detail yang cukup untuk
                        ditinjau.
                    </p>

                    {sent && (
                        <p className="mt-4 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200">
                            Terima kasih. Laporan Anda sudah dikirim untuk ditinjau.
                        </p>
                    )}

                    <Form action="/abuse-report" method="post" className="mt-5 grid gap-4">
                        {({ errors, processing }) => (
                            <>
                                <label className="block">
                                    <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                        URL yang dilaporkan
                                    </span>
                                    <input
                                        name="target_url"
                                        type="url"
                                        required
                                        maxLength={2048}
                                        placeholder="https://service.example.com"
                                        className={inputClass}
                                    />
                                    {errors.target_url && (
                                        <span className="mt-1 block text-[11.5px] text-red-400">
                                            {errors.target_url}
                                        </span>
                                    )}
                                </label>

                                <label className="block">
                                    <span className="mb-1 block text-[12px] font-medium text-zinc-300">Kategori</span>
                                    <select name="category" required defaultValue="" className={inputClass}>
                                        <option value="" disabled>
                                            Pilih kategori
                                        </option>
                                        <option value="malware">Malware</option>
                                        <option value="phishing">Phishing</option>
                                        <option value="spam">Spam</option>
                                        <option value="copyright">Hak cipta</option>
                                        <option value="other">Lainnya</option>
                                    </select>
                                    {errors.category && (
                                        <span className="mt-1 block text-[11.5px] text-red-400">{errors.category}</span>
                                    )}
                                </label>

                                <label className="block">
                                    <span className="mb-1 block text-[12px] font-medium text-zinc-300">Deskripsi</span>
                                    <textarea
                                        name="description"
                                        required
                                        minLength={1}
                                        maxLength={5000}
                                        rows={6}
                                        className="w-full rounded-md border border-white/10 bg-black/40 px-3 py-2 text-[13px] text-zinc-100 outline-none transition focus:border-[#f6821f]"
                                    />
                                    {errors.description && (
                                        <span className="mt-1 block text-[11.5px] text-red-400">
                                            {errors.description}
                                        </span>
                                    )}
                                </label>

                                <label className="block">
                                    <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                        Email (opsional)
                                    </span>
                                    <input name="reporter_email" type="email" maxLength={254} className={inputClass} />
                                    {errors.reporter_email && (
                                        <span className="mt-1 block text-[11.5px] text-red-400">
                                            {errors.reporter_email}
                                        </span>
                                    )}
                                </label>

                                <label className="block">
                                    <span className="mb-1 block text-[12px] font-medium text-zinc-300">
                                        Cek spam: berapa 3 + 4?
                                    </span>
                                    <input
                                        name="challenge_answer"
                                        inputMode="numeric"
                                        required
                                        className={inputClass}
                                    />
                                    {errors.challenge_answer && (
                                        <span className="mt-1 block text-[11.5px] text-red-400">
                                            {errors.challenge_answer}
                                        </span>
                                    )}
                                </label>

                                <button
                                    type="submit"
                                    disabled={processing}
                                    className="h-[38px] rounded-md bg-[#f6821f] px-4 text-[13px] font-medium text-[#07130d] disabled:opacity-50"
                                >
                                    {processing ? 'Mengirim…' : 'Kirim laporan'}
                                </button>
                            </>
                        )}
                    </Form>
                </section>
            </main>
        </>
    );
}
