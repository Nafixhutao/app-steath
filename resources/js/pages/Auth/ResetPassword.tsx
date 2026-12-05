import { Form, Head, Link } from '@inertiajs/react';
import { AuthShell, authInputClass, authLinkClass } from '../../components/auth-layout';
import { Button, Field } from '../../components/ui';

interface Props {
    token: string;
    email: string;
}

export default function ResetPassword({ token, email }: Props) {
    return (
        <>
            <Head title="Password baru · Stealth" />

            <AuthShell
                title="Password baru"
                description="Tautan ini berlaku sekali dan kedaluwarsa dalam 60 menit."
                footer={
                    <Link href="/login" className={authLinkClass}>
                        Kembali ke halaman masuk
                    </Link>
                }
            >
                <Form action="/reset-password" method="post" className="space-y-4">
                    {({ errors, processing }) => (
                        <>
                            <input type="hidden" name="token" value={token} />

                            <Field label="Email" error={errors.email}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="email"
                                        name="email"
                                        readOnly
                                        autoComplete="username"
                                        defaultValue={email}
                                        className={`${authInputClass} bg-kumo-elevated text-kumo-subtle focus:border-kumo-line focus:ring-0`}
                                    />
                                )}
                            </Field>

                            <Field label="Password baru" error={errors.password}>
                                {({ id, describedBy, invalid }) => (
                                    <input
                                        id={id}
                                        aria-describedby={describedBy}
                                        aria-invalid={invalid}
                                        type="password"
                                        name="password"
                                        required
                                        autoFocus
                                        autoComplete="new-password"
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
                                        className={authInputClass}
                                    />
                                )}
                            </Field>

                            <Button variant="primary" size="lg" type="submit" className="w-full" disabled={processing}>
                                {processing ? 'Menyimpan…' : 'Simpan password'}
                            </Button>
                        </>
                    )}
                </Form>
            </AuthShell>
        </>
    );
}
