import { Head, Link, useForm } from '@inertiajs/react';
import { useState } from 'react';

import {
    AuthField,
    AuthFooter,
    AuthFormBody,
    AuthNotice,
    AuthPage,
    AuthPasswordField,
    AuthSubmit,
    FOOTER_LINK_CLASS,
} from '../../components/auth-page';

interface Props {
    status?: string | null;
}

/**
 * Registration wears the sign-in screen's clothing: same canvas, column, mark,
 * title treatment and field metrics, so moving from Masuk to Daftar feels like
 * one form rather than two designs.
 */
export default function Register({ status }: Props) {
    const [showPassword, setShowPassword] = useState(false);
    const { data, setData, post, processing, errors, reset } = useForm({
        username: '',
        email: '',
        password: '',
        password_confirmation: '',
    });

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        post('/register', {
            onFinish: () => reset('password', 'password_confirmation'),
        });
    };

    return (
        <>
            <Head title="Daftar · Stealth Hosting" />

            <AuthPage headline="Daftar ke Stealth" contentId="register-content">
                <p className="mx-0 mt-1 mb-0 text-center text-[13px] leading-[20px] text-[#8b918a]">
                    Kami membuat Organization pribadi untuk Anda secara otomatis.
                </p>

                {status && <AuthNotice message={status} />}

                <AuthFormBody onSubmit={submit} className="mt-[18px]">
                    <AuthField
                        id="username"
                        label="Nama pengguna"
                        error={errors.username}
                        input={{
                            type: 'text',
                            autoComplete: 'username',
                            placeholder: 'namakamu',
                            required: true,
                            disabled: processing,
                            value: data.username,
                            onChange: (event) => setData('username', event.target.value),
                        }}
                    />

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

                    <AuthPasswordField
                        id="password"
                        label="Kata sandi"
                        error={errors.password}
                        reveal={showPassword}
                        onToggle={() => setShowPassword((visible) => !visible)}
                        input={{
                            autoComplete: 'new-password',
                            placeholder: '••••••••',
                            required: true,
                            disabled: processing,
                            value: data.password,
                            onChange: (event) => setData('password', event.target.value),
                        }}
                    />

                    <AuthPasswordField
                        id="password_confirmation"
                        label="Ulangi kata sandi"
                        error={errors.password_confirmation}
                        reveal={showPassword}
                        onToggle={() => setShowPassword((visible) => !visible)}
                        input={{
                            autoComplete: 'new-password',
                            placeholder: '••••••••',
                            required: true,
                            disabled: processing,
                            value: data.password_confirmation,
                            onChange: (event) => setData('password_confirmation', event.target.value),
                        }}
                    />

                    <AuthSubmit processing={processing} idle="Daftar" busy="Membuat akun…" />
                </AuthFormBody>

                <AuthFooter>
                    <p className="mx-0 mb-0">
                        Sudah punya akun?{' '}
                        <Link href="/login" className={FOOTER_LINK_CLASS}>
                            Masuk
                        </Link>
                    </p>
                </AuthFooter>
            </AuthPage>
        </>
    );
}
