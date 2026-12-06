import { Head, Link, useForm } from '@inertiajs/react';
import { useState } from 'react';

import {
    AuthField,
    AuthFooter,
    AuthFormBody,
    AuthPage,
    AuthPasswordField,
    AuthSubmit,
    FOOTER_LINK_CLASS,
} from '../../components/auth-page';

interface Props {
    token: string;
    email: string;
}

interface FormData {
    token: string;
    email: string;
    password: string;
    password_confirmation: string;
}

/**
 * The last step of recovery: same shell as sign-in, with the email shown but
 * locked, because it is the account the link belongs to.
 */
export default function ResetPassword({ token, email }: Props) {
    const [showPassword, setShowPassword] = useState(false);
    const { data, setData, post, processing, errors, reset } = useForm<FormData>({
        token,
        email,
        password: '',
        password_confirmation: '',
    });

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        post('/reset-password', {
            onFinish: () => reset('password', 'password_confirmation'),
        });
    };

    return (
        <>
            <Head title="Kata sandi baru · Stealth Hosting" />

            <AuthPage headline="Buat kata sandi baru" contentId="reset-content">
                <p className="mx-0 mt-1 mb-0 text-center text-[13px] leading-[20px] text-[#8b918a]">
                    Tautan ini berlaku sekali dan kedaluwarsa dalam 60 menit.
                </p>

                <AuthFormBody onSubmit={submit} className="mt-[18px]">
                    <input type="hidden" name="token" value={data.token} />

                    <AuthField
                        id="email"
                        label="Email"
                        error={errors.email}
                        input={{
                            type: 'email',
                            autoComplete: 'username',
                            readOnly: true,
                            value: data.email,
                            onChange: (event) => setData('email', event.target.value),
                        }}
                    />

                    <AuthPasswordField
                        id="password"
                        label="Kata sandi baru"
                        error={errors.password}
                        reveal={showPassword}
                        onToggle={() => setShowPassword((visible) => !visible)}
                        input={{
                            autoComplete: 'new-password',
                            required: true,
                            disabled: processing,
                            value: data.password,
                            onChange: (event) => setData('password', event.target.value),
                        }}
                    />

                    <AuthPasswordField
                        id="password_confirmation"
                        label="Ulangi kata sandi baru"
                        error={errors.password_confirmation}
                        reveal={showPassword}
                        onToggle={() => setShowPassword((visible) => !visible)}
                        input={{
                            autoComplete: 'new-password',
                            required: true,
                            disabled: processing,
                            value: data.password_confirmation,
                            onChange: (event) => setData('password_confirmation', event.target.value),
                        }}
                    />

                    <AuthSubmit processing={processing} idle="Simpan kata sandi" busy="Menyimpan…" />
                </AuthFormBody>

                <AuthFooter>
                    <p className="mx-0 mb-0">
                        <Link href="/login" className={FOOTER_LINK_CLASS}>
                            Kembali ke halaman masuk
                        </Link>
                    </p>
                </AuthFooter>
            </AuthPage>
        </>
    );
}
