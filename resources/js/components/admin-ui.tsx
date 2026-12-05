import { LayerCard } from '@cloudflare/kumo';
import type { ReactNode } from 'react';
import { Empty as SharedEmpty, Stat as SharedStat } from './ui';

export function Stat({ label, value, hint }: { label: string; value: number | string; hint?: ReactNode }) {
    return (
        <SharedStat
            label={label}
            value={typeof value === 'number' ? value.toLocaleString('id-ID') : value}
            hint={hint}
        />
    );
}

/**
 * Admin surfaces are Kumo `LayerCard`s: the secondary layer carries the title,
 * the primary layer the body — the same two-tone stack dash.cloudflare.com uses.
 */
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
    if (!title && !actions) {
        return <LayerCard>{children}</LayerCard>;
    }

    return (
        <LayerCard>
            <LayerCard.Secondary className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    {title && <h2 className="text-[13px] font-semibold text-kumo-default">{title}</h2>}
                    {description && <p className="mt-0.5 text-[11.5px] text-kumo-subtle">{description}</p>}
                </div>
                {actions}
            </LayerCard.Secondary>
            <LayerCard.Primary className="p-0">{children}</LayerCard.Primary>
        </LayerCard>
    );
}

export function Empty({ children, hint, action }: { children: ReactNode; hint?: ReactNode; action?: ReactNode }) {
    return <SharedEmpty compact title={children} hint={hint} action={action} />;
}

export function Row({ children }: { children: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center gap-3 border-b border-kumo-hairline px-4 py-3 last:border-b-0">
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

/**
 * Header cells follow Kumo's own `Table` tokens: `border-kumo-fill`, semibold,
 * default text on the base surface.
 */
export function Th({ children, className = '' }: { children: ReactNode; className?: string }) {
    return (
        <th
            scope="col"
            className={`border-b border-kumo-fill bg-kumo-base px-4 py-2 text-[11.5px] font-semibold text-kumo-default ${className}`}
        >
            {children}
        </th>
    );
}

export function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
    return (
        <td className={`border-b border-kumo-hairline px-4 py-2.5 align-middle text-kumo-default ${className}`}>
            {children}
        </td>
    );
}
