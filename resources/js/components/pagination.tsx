import { Pagination as KumoPagination } from '@cloudflare/kumo';
import { router } from '@inertiajs/react';

/**
 * Shape of the framework's serialized `Paginator` prop (see
 * `laravel::pagination`). Items live in `data`, navigation in `links`.
 */
export interface Paginator<T> {
    current_page: number;
    data: T[];
    first_page_url: string | null;
    from: number | null;
    last_page: number;
    last_page_url: string | null;
    links: { url: string | null; label: string; page: number | null; active: boolean }[];
    next_page_url: string | null;
    path: string;
    per_page: number;
    prev_page_url: string | null;
    to: number | null;
    total: number;
}

/**
 * Kumo's `Pagination` drives page changes through a callback, while the server
 * sends page URLs. Keep every other query parameter (filters, search) and send
 * the visitor to the requested page with an Inertia visit.
 */
function goToPage(paginator: Paginator<unknown>, page: number): void {
    const target = new URL(paginator.path, window.location.origin);
    const current = new URL(window.location.href);

    current.searchParams.forEach((value, key) => {
        if (key !== 'page') {
            target.searchParams.set(key, value);
        }
    });

    if (page > 1) {
        target.searchParams.set('page', String(page));
    }

    router.get(`${target.pathname}${target.search}`, {}, { preserveScroll: true, preserveState: true });
}

export function Pagination<T>({ paginator }: { paginator: Paginator<T> }) {
    return (
        <div className="border-t border-kumo-line px-4 py-3">
            <KumoPagination
                page={paginator.current_page}
                perPage={paginator.per_page}
                totalCount={paginator.total}
                setPage={(page) => goToPage(paginator as Paginator<unknown>, page)}
                labels={{
                    navigation: 'Navigasi halaman',
                    firstPage: 'Halaman pertama',
                    previousPage: 'Halaman sebelumnya',
                    nextPage: 'Halaman berikutnya',
                    lastPage: 'Halaman terakhir',
                    pageNumber: 'Nomor halaman',
                }}
            >
                <KumoPagination.Info>
                    {() => (
                        <span className="text-[12px] text-kumo-subtle tabular-nums">
                            Menampilkan {paginator.from ?? 0}–{paginator.to ?? 0} dari {paginator.total}
                        </span>
                    )}
                </KumoPagination.Info>
                <KumoPagination.Controls className="grow-0" />
            </KumoPagination>
        </div>
    );
}
