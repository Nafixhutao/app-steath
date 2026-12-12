import { Banner, Button, LinkButton } from '@cloudflare/kumo';
import { Form, Head } from '@inertiajs/react';
import { Card } from '../../components/ui';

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
            <Head title="Organization invitation" />

            <main className="flex min-h-[100dvh] items-center justify-center bg-kumo-canvas px-4 py-14 text-kumo-strong">
                <Card as="section" className="w-full max-w-[520px] p-7">
                    <p className="text-[11.5px] tracking-wide text-kumo-subtle uppercase">Invitation</p>
                    <h1 className="mt-1 text-[22px] font-semibold tracking-tight">
                        Join {invitation.organizationName}
                    </h1>
                    <p className="mt-2 text-[13px] leading-relaxed text-kumo-subtle">
                        {invitation.inviterName} mengundang{' '}
                        <span className="text-kumo-default">{invitation.email}</span> as{' '}
                        {invitation.role === 'admin' ? 'Admin' : 'Member'}.
                    </p>

                    {invitation.accepted && (
                        <Banner
                            className="mt-4"
                            size="sm"
                            variant="alert"
                            description="This invitation has already been used."
                        />
                    )}
                    {!invitation.accepted && invitation.expired && (
                        <Banner
                            className="mt-4"
                            size="sm"
                            variant="error"
                            description="This invitation has expired. Ask for a new one."
                        />
                    )}

                    {!blocked && (
                        <div className="mt-5">
                            {!signed_in ? (
                                <>
                                    <p className="text-[12.5px] text-kumo-subtle">
                                        Sign in or sign up with the invited email, then open this link again.
                                    </p>
                                    <div className="mt-3 flex gap-2">
                                        <LinkButton variant="primary" href="/login">
                                            Sign in
                                        </LinkButton>
                                        <LinkButton variant="secondary" href="/register">
                                            Sign up
                                        </LinkButton>
                                    </div>
                                </>
                            ) : email_matches ? (
                                <Form action={`/invite/${invitation.id}/accept`} method="post">
                                    {({ processing }) => (
                                        <Button variant="primary" type="submit" disabled={processing}>
                                            {processing ? 'Bergabung…' : 'Accept invitation'}
                                        </Button>
                                    )}
                                </Form>
                            ) : (
                                <Banner
                                    size="sm"
                                    variant="error"
                                    description={`You are signed in with a different email. Sign out and sign in as ${invitation.email}.`}
                                />
                            )}
                        </div>
                    )}
                </Card>
            </main>
        </>
    );
}
