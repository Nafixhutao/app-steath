import { Banner } from '@cloudflare/kumo';
import { Form, Head, usePage } from '@inertiajs/react';
import { Button, Field, inputClass } from '../components/ui';

export default function AbuseReport() {
    const page = usePage();
    const sent = new URL(page.url, 'https://placeholder').searchParams.get('sent') === '1';

    return (
        <>
            <Head title="Laporkan penyalahgunaan" />

            <main className="flex min-h-[100dvh] items-center justify-center bg-kumo-canvas px-4 py-14 text-kumo-strong">
                <section className="w-full max-w-[560px] rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-6 sm:p-7">
                    <h1 className="text-[22px] font-semibold tracking-tight">Laporkan penyalahgunaan</h1>
                    <p className="mt-1 text-[13px] leading-relaxed text-kumo-subtle">
                        Laporkan Service yang mungkin melanggar aturan platform. Sertakan detail yang cukup untuk
                        ditinjau.
                    </p>

                    {sent && (
                        <Banner
                            className="mt-4"
                            size="sm"
                            variant="default"
                            description="Terima kasih. Laporan Anda sudah dikirim untuk ditinjau."
                        />
                    )}

                    <Form action="/abuse-report" method="post" className="mt-5 grid gap-4">
                        {({ errors, processing }) => (
                            <>
                                <Field label="URL yang dilaporkan" error={errors.target_url}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="target_url"
                                            type="url"
                                            required
                                            maxLength={2048}
                                            placeholder="https://service.example.com"
                                            className={`${inputClass} h-11`}
                                        />
                                    )}
                                </Field>

                                <Field label="Kategori" error={errors.category}>
                                    {({ id, describedBy, invalid }) => (
                                        <select
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="category"
                                            required
                                            defaultValue=""
                                            className={`${inputClass} h-11`}
                                        >
                                            <option value="" disabled>
                                                Pilih kategori
                                            </option>
                                            <option value="malware">Malware</option>
                                            <option value="phishing">Phishing</option>
                                            <option value="spam">Spam</option>
                                            <option value="copyright">Hak cipta</option>
                                            <option value="other">Lainnya</option>
                                        </select>
                                    )}
                                </Field>

                                <Field label="Deskripsi" error={errors.description}>
                                    {({ id, describedBy, invalid }) => (
                                        <textarea
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="description"
                                            required
                                            minLength={1}
                                            maxLength={5000}
                                            rows={6}
                                            className={`${inputClass} min-h-[96px] resize-y py-2.5`}
                                        />
                                    )}
                                </Field>

                                <Field label="Email (opsional)" error={errors.reporter_email}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="reporter_email"
                                            type="email"
                                            maxLength={254}
                                            className={`${inputClass} h-11`}
                                        />
                                    )}
                                </Field>

                                <Field label="Cek spam: berapa 3 + 4?" error={errors.challenge_answer}>
                                    {({ id, describedBy, invalid }) => (
                                        <input
                                            id={id}
                                            aria-describedby={describedBy}
                                            aria-invalid={invalid}
                                            name="challenge_answer"
                                            inputMode="numeric"
                                            required
                                            className={`${inputClass} h-11`}
                                        />
                                    )}
                                </Field>

                                <Button
                                    variant="primary"
                                    size="lg"
                                    type="submit"
                                    className="h-11 w-full"
                                    disabled={processing}
                                >
                                    {processing ? 'Mengirim…' : 'Kirim laporan'}
                                </Button>
                            </>
                        )}
                    </Form>
                </section>
            </main>
        </>
    );
}
