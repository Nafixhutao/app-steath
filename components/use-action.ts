"use client";

import { useCallback, useState } from "react";
import { getError } from "@/lib/resource";
import { useToast } from "@/components/toast-context";

/**
 * One mutation cycle for the console: busy, error, success toast, and refresh.
 *
 * Panels used to repeat the same `setBusy(true)` / `try` / `catch` / `finally`
 * block around every button, with an `actionError` slot beside it. That made a
 * forgotten `finally` a stuck spinner and a forgotten `setActionError("")` an
 * error that outlived its form. The hook owns all four effects; a caller only
 * describes the work and, optionally, its success message.
 */

export type ActionOutcome<T> = { ok: true; data: T } | { ok: false; error: string };

export type ActionOptions<T> = {
  /** Which action is running, so a row or a button can show its own spinner. */
  key?: string;
  /** Toast shown after success; a function receives the returned value. */
  success?:
    | { title: string; description?: string }
    | ((data: T) => { title: string; description?: string } | undefined);
  /** Runs after success — typically a `useResource` refresh. */
  refresh?: () => unknown;
  /** Runs after a failure, for a surface that also shows a toast. */
  onError?: (message: string) => void;
  /** Runs after the refresh, for a caller that needs the returned value. */
  onSuccess?: (data: T) => void | Promise<void>;
};

export type ActionController = {
  /** The key of the running action, or null when nothing is running. */
  pending: string | null;
  busy: boolean;
  error: string;
  setError: (message: string) => void;
  clearError: () => void;
  run: <T>(work: () => Promise<T>, options?: ActionOptions<T>) => Promise<ActionOutcome<T>>;
};

export function useAction(): ActionController {
  const { toast } = useToast();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setErrorState] = useState("");

  const run = useCallback(
    async <T>(
      work: () => Promise<T>,
      options: ActionOptions<T> = {},
    ): Promise<ActionOutcome<T>> => {
      const key = options.key ?? "default";
      setPending(key);
      setErrorState("");

      try {
        const data = await work();
        const success =
          typeof options.success === "function" ? options.success(data) : options.success;
        if (success) {
          toast.success(success.title, success.description);
        }
        if (options.refresh) {
          await options.refresh();
        }
        if (options.onSuccess) {
          await options.onSuccess(data);
        }

        return { ok: true, data };
      } catch (cause) {
        const message = getError(cause);
        setErrorState(message);
        options.onError?.(message);
        return { ok: false, error: message };
      } finally {
        setPending((current) => (current === key ? null : current));
      }
    },
    [toast],
  );

  return {
    pending,
    busy: pending !== null,
    error,
    setError: setErrorState,
    clearError: useCallback(() => setErrorState(""), []),
    run,
  };
}
