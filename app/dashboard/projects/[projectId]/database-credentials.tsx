"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Eye, EyeOff, Loader2 } from "lucide-react";

import {
  credentialActionClass,
  credentialRowClass,
  credentialToggleClass,
  credentialValueClass,
} from "@/components/ui-classes";

/** A 32px copy target, as in the rest of the console's credential rows. */
const copyButtonClass = [
  credentialToggleClass,
  "min-w-[32px]! min-h-[32px]! rounded-control-sm",
].join(" ");

const credentialLabelClass = "flex items-center gap-[8px] text-[11.5px] font-normal text-ink-muted";

const copiedClass = "text-[11px] font-medium text-accent";

/**
 * One label/value pair with its own copy button.
 *
 * Long values (a 24-character schema, a readable user name) must not push the
 * card sideways on a 360px screen, so the value wraps with `break-all` in a
 * monospace face rather than being clipped: every character stays visible, which
 * matters when the value is being read or typed by hand.
 */
export function CredentialRow({
  label,
  value,
  onCopy,
  copied,
}: {
  label: string;
  value: string;
  onCopy: (label: string, value: string) => void;
  copied: boolean;
}) {
  return (
    <div className={credentialRowClass}>
      <span className={credentialLabelClass}>
        {label}
        {/* The copied confirmation is written out, not just an icon, so it is
            readable at a glance and announced to a screen reader. */}
        {copied ? (
          <span className={copiedClass} role="status">
            Tersalin
          </span>
        ) : null}
      </span>
      <div className="flex min-w-0 items-start gap-[10px]">
        <span className={credentialValueClass}>{value}</span>
        <button
          type="button"
          className={copyButtonClass}
          onClick={() => onCopy(label, value)}
          aria-label={`Salin ${label.toLowerCase()}`}
          title={`Salin ${label.toLowerCase()}`}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

/**
 * The password field.
 *
 * Nothing is fetched until the user asks: the value is not in the page payload,
 * not in the server-rendered HTML, and not in any storage. It is hidden again 15
 * seconds after it is revealed, so a secret left on screen does not stay there.
 *
 * Two explicit buttons rather than one ambiguous icon: "Tampilkan" shows it,
 * "Salin password" copies it, and either one performs the authenticated fetch on
 * first use.
 */
export function PasswordRow({
  fetchPassword,
  onCopied,
  onError,
  copied,
}: {
  fetchPassword: () => Promise<string>;
  onCopied: (value: string) => void;
  onError: (message: string) => void;
  copied: boolean;
}) {
  const [password, setPassword] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  // Drop the value from memory when the panel unmounts, and never leave a timer
  // running that would touch an unmounted component.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
      }
    };
  }, []);

  /** Fetches once, then reuses the value for the rest of the 15 second window. */
  const load = useCallback(async (): Promise<string | null> => {
    if (password) {
      return password;
    }

    setLoading(true);
    try {
      const value = await fetchPassword();
      if (!mounted.current) {
        return null;
      }
      setPassword(value);
      if (timer.current) {
        clearTimeout(timer.current);
      }
      timer.current = setTimeout(() => {
        if (mounted.current) {
          setPassword(null);
          setVisible(false);
        }
      }, 15_000);

      return value;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Gagal memuat password. Coba lagi.";
      if (mounted.current) {
        onError(message);
      }

      return null;
    } finally {
      if (mounted.current) {
        setLoading(false);
      }
    }
  }, [fetchPassword, onError, password]);

  async function reveal() {
    onError("");
    if (visible) {
      setVisible(false);
      return;
    }
    const value = await load();
    if (value !== null) {
      setVisible(true);
    }
  }

  async function copy() {
    onError("");
    const value = await load();
    if (value !== null) {
      onCopied(value);
    }
  }

  return (
    <div className={credentialRowClass}>
      <span className={credentialLabelClass}>
        Password
        {copied ? (
          <span className={copiedClass} role="status">
            Tersalin
          </span>
        ) : null}
      </span>
      <div className="flex min-w-0 items-start gap-[10px]">
        <span className={credentialValueClass} aria-live="polite">
          {loading ? (
            <span className="text-[12.5px] text-ink-muted">
              <Loader2
                className="mr-[6px] inline h-3.5 w-3.5 animate-spin"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              Memuat…
            </span>
          ) : visible && password ? (
            password
          ) : password ? (
            "••••••••••••••••"
          ) : (
            <span className="text-[12.5px] text-ink-muted">Tersembunyi</span>
          )}
        </span>
      </div>
      <div className="mt-[8px] flex flex-wrap gap-[8px] [@media(max-width:400px)]:w-full">
        <button
          type="button"
          className={credentialActionClass}
          onClick={() => void reveal()}
          disabled={loading}
          aria-label={visible ? "Sembunyikan password" : "Tampilkan password"}
        >
          {visible ? (
            <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          )}
          {visible ? "Sembunyikan" : "Tampilkan"}
        </button>
        <button
          type="button"
          className={credentialActionClass}
          onClick={() => void copy()}
          disabled={loading}
          aria-label="Salin password"
        >
          {copied ? (
            <Check className="h-4 w-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Copy className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          )}
          {copied ? "Tersalin" : "Salin password"}
        </button>
      </div>
    </div>
  );
}
