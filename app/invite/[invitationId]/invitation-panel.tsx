"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";

import { createProjectButtonClass, secondaryButtonClass } from "@/components/ui-classes";

export const invitationDeclineButtonClass = secondaryButtonClass;

export function InvitationPanel({ invitationId }: { invitationId: string }) {
  const router = useRouter();
  const [status, setStatus] = useState("Memeriksa undangan…");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void authClient.organization.getInvitation({ query: { id: invitationId } }).then((result) => {
      if (cancelled) return;
      if (result.error || !result.data) {
        setError(result.error?.message ?? "Undangan ini tidak valid atau sudah kedaluwarsa.");
        setStatus("");
        return;
      }
      setStatus(
        `Anda diundang bergabung ke ${result.data.organizationName} sebagai ${result.data.role}.`,
      );
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [invitationId]);

  async function accept() {
    setBusy(true);
    setError("");
    const result = await authClient.organization.acceptInvitation({ invitationId });
    setBusy(false);
    if (result.error) {
      setError(result.error.message ?? "Gagal menerima undangan. Coba lagi.");
      return;
    }
    router.replace("/dashboard");
  }

  async function decline() {
    setBusy(true);
    setError("");
    const result = await authClient.organization.rejectInvitation({ invitationId });
    setBusy(false);
    if (result.error) {
      setError(result.error.message ?? "Gagal menolak undangan. Coba lagi.");
      return;
    }
    setStatus("Undangan ditolak.");
    setReady(false);
  }

  return (
    <main className="invitation-page grid min-h-[100dvh] place-items-center bg-console p-[24px] text-ink-console">
      <section className="invitation-panel w-[min(100%,440px)] rounded-card-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-[28px]">
        <p className="m-0 mb-[6px] text-[12px] text-ink-muted">Undangan Organization</p>
        <h1 className="mb-[10px]">Bergabung ke Organization</h1>
        {status ? <p className="m-0 text-[13.5px] leading-[1.6] text-ink-muted">{status}</p> : null}
        {error ? (
          <p
            className="mt-[12px] rounded-card border border-[#8f3d48] bg-[#2a171b] px-[14px] py-[12px] text-[13px] leading-[1.5] text-[#ffb9c2]"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        {ready ? (
          <div className="mt-[20px] flex gap-[8px]">
            <button
              className={createProjectButtonClass}
              type="button"
              disabled={busy}
              onClick={() => void accept()}
            >
              {busy ? "Memproses…" : "Terima undangan"}
            </button>
            <button
              className={invitationDeclineButtonClass}
              type="button"
              disabled={busy}
              onClick={() => void decline()}
            >
              Tolak
            </button>
          </div>
        ) : null}
        <p className="mb-0 mt-[20px] text-[13px] leading-[1.6] text-ink-muted">
          <Link href="/dashboard">Kembali ke dashboard</Link>
        </p>
      </section>
    </main>
  );
}
