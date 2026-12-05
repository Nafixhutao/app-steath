import { LinkButton } from '@cloudflare/kumo';
import { Head } from '@inertiajs/react';

interface Props {
    error: {
        status: number;
        message: string;
    };
}

export default function Error({ error }: Props) {
    const title = error.status === 404 ? 'Halaman tidak ditemukan' : 'Terjadi kesalahan';

    return (
        <>
            <Head title={`${error.status} · ${title}`} />

            <main className="flex min-h-screen items-center justify-center bg-kumo-canvas px-6 py-12 text-kumo-strong">
                <div className="w-full max-w-[420px] rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line px-6 py-8">
                    <p className="font-mono text-[12px] text-kumo-subtle">{error.status}</p>
                    <h1 className="mt-2 text-[20px] font-semibold tracking-tight">{title}</h1>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-kumo-subtle">{error.message}</p>

                    <div className="mt-6 flex flex-wrap gap-2">
                        <LinkButton variant="primary" href="/dashboard">
                            Kembali ke dasbor
                        </LinkButton>
                    </div>
                </div>
            </main>
        </>
    );
}
