"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

/**
 * Shown when a signed-in User has no Organization membership left, for example
 * after deleting their last Organization. Without this gate the dashboard would
 * render with a stale fallback name and no way to recover.
 */
export function OrganizationOnboarding() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    const slug = trimmed
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!trimmed || !slug) {
      setError("Masukkan nama Organization memakai huruf atau angka.");
      return;
    }

    setBusy(true);
    setError("");
    const result = await authClient.organization.create({
      name: trimmed,
      slug: `${slug}-${crypto.randomUUID().slice(0, 8)}`,
    });
    setBusy(false);
    if (result.error) {
      setError(result.error.message ?? "Gagal membuat Organization ini. Coba lagi.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="dashboard-content">
      <div className="dashboard-page-heading [@media(max-width:760px)]:min-h-[0] [@media(max-width:760px)]:pb-[18px] flex min-h-[72px] items-start justify-between gap-[20px] pb-[20px] border-b border-[var(--color-border)]">
        <div>
          <h1>Buat Organization pertama Anda</h1>
          <p>Anda belum menjadi Member Organization mana pun. Buat satu untuk melanjutkan.</p>
        </div>
      </div>
      <section
        className="dashboard-section mt-[26px] rounded-card border border-[var(--color-border)] bg-surface"
        aria-labelledby="create-organization-heading"
      >
        <div className="dashboard-section-heading flex min-h-[42px] items-center justify-between border-b border-[var(--color-border)] px-[18px]">
          <h2 id="create-organization-heading">Detail Organization</h2>
        </div>
        <form
          className="organization-settings-form [@media(max-width:760px)]:flex-col flex gap-[12px] px-[18px] py-[18px]"
          onSubmit={create}
        >
          <label>
            Nama Organization
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
            />
          </label>
          <button className="supabase-btn-green" type="submit" disabled={busy}>
            {busy ? "Membuat…" : "Buat Organization"}
          </button>
        </form>
        {error ? (
          <div className="px-[18px] pb-[18px]">
            <p
              className="dashboard-alert py-[12px] px-[14px] border rounded-card text-[13px] is-error"
              role="alert"
            >
              {error}
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
