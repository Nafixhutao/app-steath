import { Head, Link, useForm } from '@inertiajs/react';

import {
    AuthField,
    AuthFooter,
    AuthFormBody,
    AuthNotice,
    AuthPage,
    AuthSubmit,
    FOOTER_LINK_CLASS,
} from '../../components/auth-page';

interface Props {
    status?: string | null;
}

/**
 * "Atur ulang" asks for one address, on the sign-in screen's canvas, so the
 * recovery flow never drops the visitor into a differently styled page.
 */
export default function ForgotPassword({ status }: Props) {
    const { data, setData, post, processing, errors } = useForm({
        email: '',
    });

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        post('/forgot-password');
    };

    return (
        <>
            <Head title="Lupa kata sandi · Stealth Hosting" />

            <AuthPage headline="Atur ulang kata sandi" contentId="forgot-content">
                <p className="mx-0 mt-1 mb-0 text-center text-[13px] leading-[20px] text-[#8b918a]">
                    Masukkan email akun. Kalau terdaftar, kami mengirim tautan untuk membuat kata sandi baru.
                </p>

                {status && <AuthNotice message={status} />}

                <AuthFormBody onSubmit={submit} className="mt-[18px]">
                    <AuthField
                        id="email"
                        label="Email"
                        error={errors.email}
                        input={{
                            type: 'email',
                            autoComplete: 'email',
                            placeholder: 'kamu@domain.com',
                            required: true,
                            disabled: processing,
                            value: data.email,
                            onChange: (event) => setData('email', event.target.value),
                        }}
                    />

                    <AuthSubmit processing={processing} idle="Kirim tautan" busy="Mengirim…" />
                </AuthFormBody>

                <AuthFooter>
                    <p className="mx-0 mb-0">
                        Ingat kata sandi?{' '}
                        <Link href="/login" className={FOOTER_LINK_CLASS}>
                            Masuk
                        </Link>
                    </p>
                </AuthFooter>
            </AuthPage>
        </>
    );
}
