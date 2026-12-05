import { Banner, Button, LinkButton } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';

interface InvitationView {
    id: string;
    email: string;
    role: string;
    organizationName: string;
    inviterName: string;
    expired: boolean;
    accepted: boolean;
}

export default function InvitationShow({
    invitation,
    signed_in,
    email_matches,
}: {
    invitation: InvitationView;
    signed_in: boolean;
    email_matches: boolean;
}) {
    const blocked = invitation.expired || invitation.accepted;

    return (
        <>
            <Head title="Undangan Organization" />

            <main className="flex min-h-[100dvh] items-center justify-center bg-kumo-canvas px-4 py-14 text-kumo-strong">
                <section className="w-full max-w-[520px] rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-7">
                    <p className="text-[11.5px] tracking-wide text-kumo-subtle uppercase">Undangan</p>
                    <h1 className="mt-1 text-[22px] font-semibold tracking-tight">
                        Bergabung dengan {invitation.organizationName}
                    </h1>
                    <p className="mt-2 text-[13px] leading-relaxed text-kumo-subtle">
                        {invitation.inviterName} mengundang{' '}
                        <span className="text-kumo-default">{invitation.email}</span> sebagai{' '}
                        {invitation.role === 'admin' ? 'Admin' : 'Member'}.
                    </p>

                    {invitation.accepted && (
                        <Banner className="mt-4" size="sm" variant="alert" description="Undangan ini sudah dipakai." />
                    )}
                    {!invitation.accepted && invitation.expired && (
                        <Banner
                            className="mt-4"
                            size="sm"
                            variant="error"
                            description="Undangan ini sudah kedaluwarsa. Minta undangan baru."
                        />
                    )}

                    {!blocked && (
                        <div className="mt-5">
                            {!signed_in ? (
                                <>
                                    <p className="text-[12.5px] text-kumo-subtle">
                                        Masuk atau daftar dengan email yang diundang, lalu buka tautan ini lagi.
                                    </p>
                                    <div className="mt-3 flex gap-2">
                                        <LinkButton variant="primary" href="/login">
                                            Masuk
                                        </LinkButton>
                                        <LinkButton variant="secondary" href="/register">
                                            Daftar
                                        </LinkButton>
                                    </div>
                                </>
                            ) : email_matches ? (
                                <Form action={`/invite/${invitation.id}/accept`} method="post">
                                    {({ processing }) => (
                                        <Button variant="primary" type="submit" disabled={processing}>
                                            {processing ? 'Bergabung…' : 'Terima undangan'}
                                        </Button>
                                    )}
                                </Form>
                            ) : (
                                <Banner
                                    size="sm"
                                    variant="error"
                                    description={`Anda masuk dengan email lain. Keluar lalu masuk dengan ${invitation.email}.`}
                                />
                            )}
                        </div>
                    )}
                </section>
            </main>
        </>
    );
}
