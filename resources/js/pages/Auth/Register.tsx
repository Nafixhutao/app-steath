import { Form, Head, Link } from '@inertiajs/react';
import { AuthShell, authInputClass, authLinkClass } from '../../components/auth-layout';
import { Button, Field } from '../../components/ui';

export default function Register() {
    return (
        <>
            <Head title="Daftar · Stealth" />

            <AuthShell
                title="Daftar"
                description="Kami membuat Organization pribadi untuk Anda secara otomatis."
                footer={
                    <>
                        Sudah punya akun?{' '}
                        <Link href="/login" className={authLinkClass}>
                            Masuk
                        </Link>
                    </>
                }
            >
                <Form action="/register" method="post" className="space-y-4">
                    {({ errors, processing }) => (
                        <>
                            <Field label="Nama pengguna" error={errors.username}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="text"
                                        name="username"
                                        required
                                        autoComplete="username"
                                        placeholder="namakamu"
                                        className={authInputClass}
                                    />
                                )}
                            </Field>

                            <Field label="Email" error={errors.email}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="email"
                                        name="email"
                                        required
                                        autoComplete="email"
                                        placeholder="kamu@domain.com"
                                        className={authInputClass}
                                    />
                                )}
                            </Field>

                            <Field label="Password" error={errors.password}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="password"
                                        name="password"
                                        required
                                        autoComplete="new-password"
                                        placeholder="••••••••"
                                        className={authInputClass}
                                    />
                                )}
                            </Field>

                            <Field label="Ulangi password" error={errors.password_confirmation}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="password"
                                        name="password_confirmation"
                                        required
                                        autoComplete="new-password"
                                        placeholder="••••••••"
                                        className={authInputClass}
                                    />
                                )}
                            </Field>

                            <Button variant="primary" size="lg" type="submit" className="w-full" disabled={processing}>
                                {processing ? 'Membuat akun…' : 'Daftar'}
                            </Button>
                        </>
                    )}
                </Form>
            </AuthShell>
        </>
    );
}
