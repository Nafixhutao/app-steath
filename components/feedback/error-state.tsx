"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

import { errorMessage } from "@/lib/error-message";

// Kept as a re-export because `features/admin` imports the mapper from this
// component; the single implementation lives in `lib/error-message`.
export { errorMessage };

/** The bordered error card with its retry button, ported from stealth-forge. */
export function ErrorState({
  error,
  retry,
  title = "Gagal memuat tampilan ini",
  className,
}: {
  error: unknown;
  retry?: () => void;
  title?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "rounded-lg border border-[var(--projects-danger)]/20 bg-[var(--projects-danger)]/[0.04] p-4",
        className,
      )}
    >
      <div className="flex items-center gap-2 text-[var(--projects-text)]">
        <AlertTriangle className="size-4" aria-hidden="true" /> {title}
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-2">
        <p className="m-0 text-[13px] text-[var(--projects-muted)]">{errorMessage(error)}</p>
        {retry ? (
          <button
            type="button"
            onClick={retry}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--projects-border)] bg-[var(--projects-control)] px-2.5 text-[12.5px] text-[var(--projects-text)] transition-colors hover:border-[var(--projects-border-hover)]"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" /> Coba lagi
          </button>
        ) : null}
      </div>
    </div>
  );
}
