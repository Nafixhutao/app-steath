import {
    Badge as KumoBadge,
    Button as KumoButton,
    cn,
    Dialog,
    Empty as KumoEmpty,
    inputVariants,
    LinkButton as KumoLinkButton,
    LayerCard,
} from '@cloudflare/kumo';
import { Form } from '@inertiajs/react';
import { useId, type ReactNode } from 'react';

/**
 * Shared primitives for the console, built on Cloudflare's own Kumo components
 * (`@cloudflare/kumo` — the library dash.cloudflare.com ships). Nothing here
 * re-invents button, badge, dialog, input or empty-state styling: the class
 * strings come from Kumo's `buttonVariants()` / `inputVariants()`, and the
 * interactive pieces are the real components, so focus rings, emphasis
 * gradients and the surface hierarchy match the dashboard exactly.
 */

/** Kumo's `Input` base classes; `w-full` because console fields fill their column. */
export const inputClass = cn(inputVariants({ size: 'base', focusIndicator: true }), 'w-full');

/** Re-exported so pages import the buttons from one place. */
export { KumoButton as Button, KumoLinkButton as LinkButton };

/** Reads the XSRF cookie Laravel sets so `fetch` mutations pass CSRF validation. */
export function csrfToken(): string {
    const match = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
}

export const statusLabels: Record<string, string> = {
    queued: 'Antre',
    pending: 'Menunggu',
    scheduled: 'Terjadwal',
    building: 'Membangun',
    deploying: 'Menerapkan',
    provisioning: 'Menyiapkan',
    running: 'Berjalan',
    not_deployed: 'Belum di-deploy',
    live: 'Berjalan',
    succeeded: 'Selesai',
    completed: 'Selesai',
    finished: 'Selesai',
    failed: 'Gagal',
    error: 'Error',
    cancelled: 'Dibatalkan',
    canceled: 'Dibatalkan',
    stopped: 'Berhenti',
    paused: 'Dijeda',
    healthy: 'Sehat',
    unhealthy: 'Tidak sehat',
    degraded: 'Menurun',
    critical: 'Kritis',
    warning: 'Peringatan',
    investigating: 'Diselidiki',
    identified: 'Teridentifikasi',
    monitoring: 'Dipantau',
    resolved: 'Selesai',
    triaged: 'Ditriase',
    open: 'Terbuka',
    closed: 'Ditutup',
    archived: 'Diarsipkan',
    active: 'Aktif',
    inactive: 'Nonaktif',
    suspended: 'Ditangguhkan',
    working: 'Bekerja',
    idle: 'Siaga',
};

export function statusLabel(status: string): string {
    return statusLabels[status.toLowerCase()] ?? status.replaceAll('_', ' ');
}

/** Kumo `Badge` variants, mapped from the raw status string. */
function statusVariant(status: string): 'success' | 'error' | 'warning' | 'secondary' {
    const value = status.toLowerCase();

    if (['running', 'live', 'succeeded', 'completed', 'finished', 'healthy', 'active', 'resolved'].includes(value)) {
        return 'success';
    }

    if (['failed', 'error', 'unhealthy', 'critical', 'suspended'].includes(value)) {
        return 'error';
    }

    if (
        ['queued', 'pending', 'scheduled', 'building', 'deploying', 'warning', 'degraded', 'investigating'].includes(
            value,
        )
    ) {
        return 'warning';
    }

    return 'secondary';
}

export function Badge({ status, label }: { status: string; label?: string }) {
    return <KumoBadge variant={statusVariant(status)}>{label ?? statusLabel(status)}</KumoBadge>;
}

/** Inline status dot, using the same four tones as the badge mapping. */
export function Dot({ status }: { status: string }) {
    const variant = statusVariant(status);
    const tone =
        variant === 'success'
            ? 'bg-kumo-success'
            : variant === 'error'
              ? 'bg-kumo-danger'
              : variant === 'warning'
                ? 'bg-kumo-warning'
                : 'bg-kumo-interact';

    return <span aria-hidden="true" className={`inline-block size-1.5 shrink-0 rounded-full ${tone}`} />;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
    return (
        <LayerCard className="px-4 py-3.5">
            <p className="text-xs font-medium tracking-wide text-kumo-subtle uppercase">{label}</p>
            <p className="mt-1 text-[22px] leading-none font-semibold tracking-tight text-kumo-strong tabular-nums">
                {value}
            </p>
            {hint && <p className="mt-1.5 text-xs text-kumo-subtle">{hint}</p>}
        </LayerCard>
    );
}

/** Kumo's `Empty` needs plain strings; JSX titles fall back to the same layout. */
function plainText(node: ReactNode): string | null {
    if (typeof node === 'string') {
        return node;
    }

    if (typeof node === 'number') {
        return String(node);
    }

    return null;
}

export function Empty({
    title,
    hint,
    action,
    compact = false,
    children,
}: {
    title?: ReactNode;
    hint?: ReactNode;
    action?: ReactNode;
    compact?: boolean;
    children?: ReactNode;
}) {
    const heading = title ?? children;
    const text = plainText(heading);
    const description = plainText(hint);

    if (text !== null) {
        return (
            <KumoEmpty
                size={compact ? 'sm' : 'base'}
                title={text}
                description={description ?? undefined}
                contents={action}
            />
        );
    }

    return (
        <div
            className={`flex w-full flex-col items-center rounded-xl border border-kumo-fill bg-kumo-control text-kumo-default ${
                compact ? 'gap-4 px-6 py-8' : 'gap-6 px-10 py-16'
            }`}
        >
            <h2 className="text-base font-semibold text-kumo-strong">{heading}</h2>
            {hint && (
                <p className="max-w-md text-center text-sm leading-normal text-balance text-kumo-subtle">{hint}</p>
            )}
            {action}
        </div>
    );
}

/**
 * Label + control + error/hint. The render prop receives the id wiring so each
 * control stays labelled and described for screen readers — Kumo's `Input` does
 * this internally, but the console's mixed controls (selects, textareas,
 * checkbox groups) still need it.
 */
export function Field({
    label,
    error,
    hint,
    children,
    className = '',
}: {
    label: string;
    error?: string;
    hint?: string;
    children: (props: { id: string; describedBy?: string; invalid?: true }) => ReactNode;
    className?: string;
}) {
    const id = useId();
    const errorId = `${id}-error`;
    const hintId = `${id}-hint`;
    const describedBy = error ? errorId : hint ? hintId : undefined;

    return (
        <div className={`grid gap-2 ${className}`}>
            <label htmlFor={id} className="m-0 block text-base font-medium text-kumo-default">
                {label}
            </label>
            {children({ id, describedBy, invalid: error ? true : undefined })}
            {hint && !error && (
                <p id={hintId} className="text-sm leading-snug text-kumo-subtle">
                    {hint}
                </p>
            )}
            {error && (
                <p id={errorId} role="alert" className="text-sm leading-snug text-kumo-danger">
                    {error}
                </p>
            )}
        </div>
    );
}

/**
 * Kumo `Dialog` in a controlled shell. `size` follows Kumo's own scale
 * (`sm` 288px, `base` 384px, `lg` 512px, `xl` 768px).
 */
export function Modal({
    open,
    onClose,
    title,
    description,
    children,
    footer,
    size = 'base',
}: {
    open: boolean;
    onClose: () => void;
    title: string;
    description?: string;
    children: ReactNode;
    footer?: ReactNode;
    size?: 'sm' | 'base' | 'lg' | 'xl';
}) {
    return (
        <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
            <Dialog size={size} className="p-5">
                <div className="mb-1 flex items-start justify-between gap-4">
                    <Dialog.Title className="text-base font-semibold text-kumo-strong">{title}</Dialog.Title>
                    <Dialog.Close
                        aria-label="Tutup dialog"
                        render={(props) => (
                            <button
                                {...props}
                                type="button"
                                className="flex size-6 shrink-0 items-center justify-center rounded-md text-kumo-subtle transition hover:bg-kumo-tint hover:text-kumo-default"
                            >
                                <span aria-hidden="true">×</span>
                            </button>
                        )}
                    />
                </div>
                {description && (
                    <Dialog.Description className="text-sm text-kumo-subtle">{description}</Dialog.Description>
                )}
                <div className="mt-4 text-sm text-kumo-default">{children}</div>
                {footer && <div className="mt-5 flex flex-wrap items-center justify-end gap-2">{footer}</div>}
            </Dialog>
        </Dialog.Root>
    );
}

/**
 * Confirmation dialog for destructive or disruptive actions. Pass `action` to
 * submit an Inertia form, or `onConfirm` for a JSON request. Every destructive
 * control in the console goes through this so wording and the danger affordance
 * stay consistent.
 */
export function ConfirmModal({
    open,
    onClose,
    title,
    description,
    children,
    confirmLabel = 'Hapus',
    tone = 'danger',
    action,
    method = 'delete',
    onConfirm,
    processing = false,
}: {
    open: boolean;
    onClose: () => void;
    title: string;
    description?: string;
    children?: ReactNode;
    confirmLabel?: string;
    tone?: 'danger' | 'primary';
    /** Inertia form target. Mutually exclusive with `onConfirm`. */
    action?: string;
    method?: 'post' | 'patch' | 'delete';
    /** Called for actions that are sent with `fetch` instead of an Inertia form. */
    onConfirm?: () => void;
    processing?: boolean;
}) {
    if (!open) {
        return null;
    }

    const dialog = (busy: boolean) => (
        <Modal
            open
            onClose={onClose}
            title={title}
            description={description}
            footer={
                <>
                    <KumoButton variant="secondary" type="button" onClick={onClose} disabled={busy}>
                        Batal
                    </KumoButton>
                    <KumoButton
                        variant={tone === 'danger' ? 'destructive' : 'primary'}
                        type={action ? 'submit' : 'button'}
                        onClick={action ? undefined : onConfirm}
                        disabled={busy}
                    >
                        {busy ? 'Memproses…' : confirmLabel}
                    </KumoButton>
                </>
            }
        >
            {children}
        </Modal>
    );

    if (action) {
        return (
            <Form action={action} method={method} onSuccess={onClose}>
                {({ processing: submitting }) => dialog(submitting)}
            </Form>
        );
    }

    return dialog(processing);
}
