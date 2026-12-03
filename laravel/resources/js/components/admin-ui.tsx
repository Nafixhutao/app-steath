import type { ReactNode } from 'react';

export function Stat({ label, value }: { label: string; value: number | string }) {
    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3.5">
            <p className="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{label}</p>
            <p className="mt-1 text-[22px] leading-none font-semibold tracking-tight tabular-nums">
                {typeof value === 'number' ? value.toLocaleString('id-ID') : value}
            </p>
        </div>
    );
}

export function Card({
    title,
    description,
    actions,
    children,
}: {
    title?: string;
    description?: string;
    actions?: ReactNode;
    children: ReactNode;
}) {
    return (
        <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
            {(title || actions) && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
                    <div>
                        {title && <h2 className="text-[13px] font-semibold text-zinc-300">{title}</h2>}
                        {description && <p className="mt-0.5 text-[11.5px] text-zinc-500">{description}</p>}
                    </div>
                    {actions}
                </div>
            )}
            {children}
        </section>
    );
}

export function Empty({ children }: { children: ReactNode }) {
    return <p className="px-4 py-6 text-center text-[12.5px] text-zinc-500">{children}</p>;
}

export function Row({ children }: { children: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-4 py-3 last:border-b-0">
            {children}
        </div>
    );
}

export function Table({ children }: { children: ReactNode }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">{children}</table>
        </div>
    );
}

export function Th({ children, className = '' }: { children: ReactNode; className?: string }) {
    return (
        <th
            className={`border-b border-white/10 px-4 py-2 text-[10.5px] font-medium tracking-wide text-zinc-500 uppercase ${className}`}
        >
            {children}
        </th>
    );
}

export function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
    return (
        <td className={`border-b border-white/5 px-4 py-2.5 align-middle text-zinc-300 ${className}`}>{children}</td>
    );
}
