import { Form, Head, Link } from '@inertiajs/react';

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

            <main className="flex min-h-[100dvh] items-center justify-center bg-[#0a0b0d] px-4 py-14 text-zinc-100">
                <section className="w-full max-w-[520px] rounded-xl border border-white/10 bg-white/[0.02] p-7">
                    <p className="text-[11.5px] tracking-wide text-zinc-500 uppercase">Undangan</p>
                    <h1 className="mt-1 text-[22px] font-semibold tracking-tight">
                        Bergabung dengan {invitation.organizationName}
                    </h1>
                    <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
                        {invitation.inviterName} mengundang <span className="text-zinc-200">{invitation.email}</span>{' '}
                        sebagai {invitation.role === 'admin' ? 'Admin' : 'Member'}.
                    </p>

                    {invitation.accepted && (
                        <p className="mt-4 rounded-md border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-[12.5px] text-amber-200">
                            Undangan ini sudah dipakai.
                        </p>
                    )}
                    {!invitation.accepted && invitation.expired && (
                        <p className="mt-4 rounded-md border border-red-500/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
                            Undangan ini sudah kedaluwarsa. Minta undangan baru.
                        </p>
                    )}

                    {!blocked && (
                        <div className="mt-5">
                            {!signed_in ? (
                                <>
                                    <p className="text-[12.5px] text-zinc-500">
                                        Masuk atau daftar dengan email yang diundang, lalu buka tautan ini lagi.
                                    </p>
                                    <div className="mt-3 flex gap-2">
                                        <Link
                                            href="/login"
                                            className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] no-underline"
                                        >
                                            Masuk
                                        </Link>
                                        <Link
                                            href="/register"
                                            className="rounded-md border border-white/10 px-3.5 py-1.5 text-[12.5px] text-zinc-300 no-underline"
                                        >
                                            Daftar
                                        </Link>
                                    </div>
                                </>
                            ) : email_matches ? (
                                <Form action={`/invite/${invitation.id}/accept`} method="post">
                                    {({ processing }) => (
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className="rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                        >
                                            {processing ? 'Bergabung…' : 'Terima undangan'}
                                        </button>
                                    )}
                                </Form>
                            ) : (
                                <p className="rounded-md border border-red-500/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
                                    Anda masuk dengan email lain. Keluar lalu masuk dengan {invitation.email}.
                                </p>
                            )}
                        </div>
                    )}
                </section>
            </main>
        </>
    );
}
