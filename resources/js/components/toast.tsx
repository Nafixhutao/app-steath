import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Tone = 'success' | 'error';

interface ToastItem {
    id: number;
    message: string;
    tone: Tone;
}

const ToastContext = createContext<(message: string, tone?: Tone) => void>(() => {});

/** Returns a `show(message, tone)` function that queues a toast (max 3 on screen). */
export function useToast() {
    return useContext(ToastContext);
}

/**
 * Minimal toast host for feedback that outlives the element that triggered it
 * (a copied link, a failed reveal). Success and failure only; pages keep their
 * inline banners for anything that needs room to explain.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
    const [toasts, setToasts] = useState<ToastItem[]>([]);
    const next = useRef(0);
    // A toast that slides is decoration; anyone who asked the OS for less motion
    // gets the same list without the travel.
    const reduced = useReducedMotion();

    const show = useCallback((message: string, tone: Tone = 'success') => {
        const id = next.current++;
        setToasts((current) => [...current.slice(-2), { id, message, tone }]);
    }, []);

    useEffect(() => {
        if (toasts.length === 0) {
            return;
        }

        const timer = window.setTimeout(() => setToasts((current) => current.slice(1)), 4000);
        return () => window.clearTimeout(timer);
    }, [toasts]);

    return (
        <ToastContext.Provider value={show}>
            {children}
            <div aria-live="polite" className="fixed right-4 bottom-4 z-[70] flex w-full max-w-xs flex-col gap-2">
                <AnimatePresence initial={false}>
                    {toasts.map((toast) => (
                        <motion.div
                            key={toast.id}
                            role="status"
                            initial={{ opacity: 0, y: reduced ? 0 : 8, scale: reduced ? 1 : 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, scale: reduced ? 1 : 0.98 }}
                            transition={{ duration: reduced ? 0 : 0.16, ease: 'easeOut' }}
                            className={`flex items-center gap-2.5 rounded-xl bg-kumo-base px-3 py-2.5 text-[12.5px] shadow-lg ring ${
                                toast.tone === 'success'
                                    ? 'text-kumo-success ring-kumo-success'
                                    : 'text-kumo-danger ring-kumo-danger'
                            }`}
                        >
                            <span
                                aria-hidden="true"
                                className={`size-1.5 shrink-0 rounded-full ${
                                    toast.tone === 'success' ? 'bg-kumo-success' : 'bg-kumo-danger'
                                }`}
                            />
                            <span className="min-w-0 flex-1">{toast.message}</span>
                            <button
                                type="button"
                                aria-label="Close notification"
                                onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}
                                className="-m-1 flex size-6 shrink-0 items-center justify-center rounded text-kumo-inactive transition hover:bg-kumo-tint hover:text-kumo-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand/60"
                            >
                                <span aria-hidden="true">×</span>
                            </button>
                        </motion.div>
                    ))}
                </AnimatePresence>
            </div>
        </ToastContext.Provider>
    );
}
