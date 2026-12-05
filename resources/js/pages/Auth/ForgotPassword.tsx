import { Banner } from '@cloudflare/kumo';
import { Form, Head, Link, usePage } from '@inertiajs/react';
import { AuthShell, authInputClass, authLinkClass } from '../../components/auth-layout';
import { Button, Field } from '../../components/ui';

export default function ForgotPassword() {
    const { status } = usePage<{ status?: string | null }>().props;

    return (
        <>
            <Head title="Lupa password · Stealth" />

            <AuthShell
                title="Lupa password"
                description="Masukkan email akun. Kalau terdaftar, kami mengirim tautan untuk membuat password baru."
                footer={
                    <>
                        Ingat password?{' '}
                        <Link href="/login" className={authLinkClass}>
                            Masuk
                        </Link>
                    </>
                }
            >
                {status && <Banner className="mb-4" size="sm" variant="default" description={status} />}

                <Form action="/forgot-password" method="post" className="space-y-4">
                    {({ errors, processing }) => (
                        <>
                            <Field label="Email" error={errors.email}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="email"
                                        name="email"
                                        required
                                        autoFocus
                                        autoComplete="email"
                                        placeholder="kamu@domain.com"
                                        className={authInputClass}
                                    />
                                )}
                            </Field>

                            <Button variant="primary" size="lg" type="submit" className="w-full" disabled={processing}>
                                {processing ? 'Mengirim…' : 'Kirim tautan'}
                            </Button>
                        </>
                    )}
                </Form>
            </AuthShell>
        </>
    );
}
