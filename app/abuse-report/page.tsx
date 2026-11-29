"use client";

import { useState } from "react";

export default function AbuseReportPage() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/abuse-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(form)),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error?.message ?? "Gagal mengirim laporan. Coba lagi.");
      event.currentTarget.reset();
      setMessage("Terima kasih. Laporan Anda sudah dikirim untuk ditinjau.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Gagal mengirim laporan. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-console px-[16px] py-[56px] text-ink">
      <section className="auth-card w-[min(100%,560px)] rounded-card-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-[28px]">
        <h1>Laporkan penyalahgunaan</h1>
        <p>
          Laporkan Service yang mungkin melanggar aturan platform. Sertakan detail yang cukup untuk
          ditinjau.
        </p>
        <form className="auth-form grid gap-4" onSubmit={submit}>
          <label>
            URL yang dilaporkan
            <input
              name="targetUrl"
              type="url"
              required
              maxLength={2048}
              placeholder="https://service.example.com"
            />
          </label>
          <label>
            Kategori
            <select name="category" required>
              <option value="">Pilih kategori</option>
              <option value="malware">Malware</option>
              <option value="phishing">Phishing</option>
              <option value="spam">Spam</option>
              <option value="copyright">Hak cipta</option>
              <option value="other">Lainnya</option>
            </select>
          </label>
          <label>
            Deskripsi
            <textarea name="description" required minLength={1} maxLength={5000} rows={6} />
          </label>
          <label>
            Email (opsional)
            <input name="reporterEmail" type="email" maxLength={254} />
          </label>
          <label>
            Cek spam: berapa 3 + 4?
            <input name="challengeAnswer" inputMode="numeric" required />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Mengirim…" : "Kirim laporan"}
          </button>
        </form>
        {message ? (
          <p
            className="auth-message mx-0 mb-0 mt-[16px] text-[13px] leading-[1.5] text-ink-muted"
            role="status"
          >
            {message}
          </p>
        ) : null}
      </section>
    </main>
  );
}
