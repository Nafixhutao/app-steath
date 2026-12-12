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
 * "Reset password" asks for one address, on the sign-in screen's canvas, so the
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
            <Head title="Forgot password · Stealth Hosting" />

            <AuthPage headline="Reset your password" contentId="forgot-content">
                <p className="mx-0 mt-1 mb-0 text-center text-[13px] leading-[20px] text-[#8b918a]">
                    Enter the account email. If it is registered, we send a link to create a new password.
                </p>

                {status && <AuthNotice message={status} />}

                <AuthFormBody onSubmit={submit} className="mt-4.5">
                    <AuthField
                        id="email"
                        label="Email"
                        error={errors.email}
                        input={{
                            type: 'email',
                            autoComplete: 'email',
                            placeholder: 'you@domain.com',
                            required: true,
                            disabled: processing,
                            value: data.email,
                            onChange: (event) => setData('email', event.target.value),
                        }}
                    />

                    <AuthSubmit processing={processing} idle="Send link" busy="Mengirim…" />
                </AuthFormBody>

                <AuthFooter>
                    <p className="mx-0 mb-0">
                        Remembered your password?{' '}
                        <Link href="/login" className={FOOTER_LINK_CLASS}>
                            Sign in
                        </Link>
                    </p>
                </AuthFooter>
            </AuthPage>
        </>
    );
}
