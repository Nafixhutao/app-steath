"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

export type ToastType = "success" | "error" | "info";

export interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
}

interface ToastContextType {
  toast: {
    success: (title: string, message?: string) => void;
    error: (title: string, message?: string) => void;
    info: (title: string, message?: string) => void;
  };
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  const addToast = useCallback((type: ToastType, title: string, message?: string) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, type, title, message }]);

    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
    timers.current.push(timer);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useMemo(
    () => ({
      success: (title: string, message?: string) => addToast("success", title, message),
      error: (title: string, message?: string) => addToast("error", title, message),
      info: (title: string, message?: string) => addToast("info", title, message),
    }),
    [addToast],
  );
  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-[20px] right-[20px] z-[150] flex w-[calc(100vw_-_40px)] max-w-[360px] flex-col gap-[8px]"
        aria-live="polite"
        aria-atomic="true"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-card pointer-events-auto flex items-start gap-[10px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[14px] py-[12px] [box-shadow:0_12px_30px_rgba(0,0,0,0.35)] animate-[toastSlideUp_180ms_cubic-bezier(0.16,1,0.3,1)] toast-${t.type}`}
            role="alert"
          >
            <div className="shrink-0 mt-[1px]">
              {t.type === "success" && (
                <CheckCircle2 className="h-4 w-4 text-accent" strokeWidth={1.5} />
              )}
              {t.type === "error" && (
                <AlertCircle className="h-4 w-4 text-[var(--color-danger)]" strokeWidth={1.5} />
              )}
              {t.type === "info" && <Info className="h-4 w-4 text-ink-muted" strokeWidth={1.5} />}
            </div>
            <div className="flex-1 min-w-0">
              <strong className="block text-[13px] font-semibold text-ink">{t.title}</strong>
              {t.message && (
                <p className="mx-0 mb-0 mt-[2px] text-[12px] leading-[1.45] text-ink-muted [word-break:break-word]">
                  {t.message}
                </p>
              )}
            </div>
            <button
              type="button"
              className="flex shrink-0 cursor-pointer border-0 bg-transparent p-[2px] text-ink-muted hover:text-ink"
              onClick={() => removeToast(t.id)}
              aria-label="Tutup notifikasi"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    // Graceful fallback if used outside provider
    return {
      toast: {
        success: () => {},
        error: () => {},
        info: () => {},
      },
    };
  }
  return context;
}
