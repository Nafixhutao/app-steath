"use client";

import Image from "next/image";
import Link from "next/link";
import { FormEvent, Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { EyeMark, authSubmitClass } from "@/components/auth-form";

import { passwordToggleClass, skipLinkClass } from "@/components/ui-classes";

/** The two reset-password form states the /forgot-password flow walks through:
 * requesting the link (by email) and answering it (token from the URL). */

function BrandHeading({ title }: { title: string }) {
  return (
    <>
      <div className="brand-mark flex justify-center h-[56px] w-[56px] mt-0 mb-[24px] mx-auto">
        <Image
          src="/stealth-cat.png"
          alt="Stealth"
          width={56}
          height={56}
          priority
          className="w-[56px] h-[56px] object-contain"
        />
      </div>
      <h1 className="text-center">{title}</h1>
    </>
  );
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState("");
  const [isError, setIsError] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email) {
      setIsError(true);
      setNotice("Masukkan email yang Anda pakai saat mendaftar.");
      return;
    }

    setIsLoading(true);
    setNotice("");
    setIsError(false);

    const redirectTo = `${window.location.origin}/reset-password`;
    const result = await authClient.requestPasswordReset({ email, redirectTo });

    setIsLoading(false);
    if (result.error) {
      setIsError(true);
      setNotice(result.error.message || "Gagal memulai reset. Coba lagi.");
      return;
    }

    setNotice(
      "Jika alamat tersebut terdaftar, tautan reset sudah dibuat. Pengiriman email belum dikonfigurasi, jadi minta administrator memberikan tautan dari log server.",
    );
  }

  return (
    <main className="auth-page flex min-h-[100dvh] flex-col items-center bg-console px-[16px] py-[56px] text-ink-console [@media(max-width:480px)]:pb-[40px] [@media(max-width:480px)]:pt-[40px]">
      <a className={skipLinkClass} href="#reset-content">
        Lewati ke konten
      </a>

      <div id="reset-content" className="login-content w-[min(100%,364px)] m-auto">
        <BrandHeading title="Atur ulang kata sandi" />
        <p className="auth-lead mx-0 mb-[20px] mt-[8px] text-[13px] leading-[1.6] text-ink-muted">
          Masukkan email yang Anda pakai saat mendaftar; tautan reset yang berlaku satu jam akan
          dibuat untuk akun itu.
        </p>

        <p
          className={
            isError
              ? "mt-3 rounded-control border border-[#8f3d48] bg-[#2a171b] px-3 py-2 text-[12.5px] leading-[1.5] text-[#ffb9c2]"
              : notice
                ? "mt-3 rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-3 py-2 text-[12.5px] leading-[1.5] text-ink-console"
                : "sr-only"
          }
          role="status"
          aria-live="polite"
        >
          {notice}
        </p>

        <form className="auth-fields grid gap-[18px]" onSubmit={handleSubmit} noValidate>
          <div className="auth-field grid gap-[7px]">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={isLoading}
            />
          </div>
          <button type="submit" className={authSubmitClass} disabled={isLoading}>
            {isLoading ? "Membuat tautan…" : "Kirim tautan reset"}
          </button>
        </form>

        <p className="support-copy mx-0 mb-0 mt-[20px] text-center text-[13px] leading-[20px] text-ink-muted">
          <Link href="/login">Kembali ke halaman masuk</Link>
        </p>
      </div>
    </main>
  );
}

/** The /reset-password route: fully static shell, token streamed via the query. */
export function ResetPasswordForm() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordTokenReader />
    </Suspense>
  );
}

function ResetPasswordTokenReader() {
  const token = useSearchParams().get("token") ?? "";
  return <ResetPasswordTokenForm token={token} />;
}

function ResetPasswordTokenForm({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState("");
  const [isError, setIsError] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  if (!token) {
    return (
      <main className="auth-page flex min-h-[100dvh] flex-col items-center bg-console px-[16px] py-[56px] text-ink-console [@media(max-width:480px)]:pb-[40px] [@media(max-width:480px)]:pt-[40px]">
        <div className="login-content w-[min(100%,364px)] m-auto">
          <BrandHeading title="Tautan reset tidak valid" />
          <p className="auth-lead mx-0 mb-[20px] mt-[8px] text-[13px] leading-[1.6] text-ink-muted">
            Tautan reset ini tidak memiliki token atau sudah kedaluwarsa. Minta tautan baru dan coba
            lagi dalam satu jam.
          </p>
          <p className="support-copy mx-0 mb-0 mt-[20px] text-center text-[13px] leading-[20px] text-ink-muted">
            <Link href="/forgot-password">Minta tautan reset baru</Link> ·{" "}
            <Link href="/login">Masuk</Link>
          </p>
        </div>
      </main>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) {
      setIsError(true);
      setNotice("Kata sandi baru minimal 8 karakter.");
      return;
    }

    setIsLoading(true);
    setNotice("");
    setIsError(false);

    const result = await authClient.resetPassword({ newPassword: password, token });

    setIsLoading(false);
    if (result.error) {
      setIsError(true);
      setNotice(
        result.error.message || "Gagal mengatur ulang kata sandi. Minta tautan baru dan coba lagi.",
      );
      return;
    }

    setNotice("Kata sandi diperbarui. Anda bisa masuk dengan kata sandi baru sekarang.");
  }

  return (
    <main className="auth-page flex min-h-[100dvh] flex-col items-center bg-console px-[16px] py-[56px] text-ink-console [@media(max-width:480px)]:pb-[40px] [@media(max-width:480px)]:pt-[40px]">
      <a className={skipLinkClass} href="#reset-content">
        Lewati ke konten
      </a>

      <div id="reset-content" className="login-content w-[min(100%,364px)] m-auto">
        <BrandHeading title="Buat kata sandi baru" />
        <p className="auth-lead mx-0 mb-[20px] mt-[8px] text-[13px] leading-[1.6] text-ink-muted">
          Pilih kata sandi minimal 8 karakter untuk akun ini.
        </p>

        <p
          className={
            isError
              ? "mt-3 rounded-control border border-[#8f3d48] bg-[#2a171b] px-3 py-2 text-[12.5px] leading-[1.5] text-[#ffb9c2]"
              : notice
                ? "mt-3 rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-3 py-2 text-[12.5px] leading-[1.5] text-ink-console"
                : "sr-only"
          }
          role="status"
          aria-live="polite"
        >
          {notice}
        </p>

        <form className="auth-fields grid gap-[18px]" onSubmit={handleSubmit} noValidate>
          <div className="auth-field grid gap-[7px]">
            <label htmlFor="password">Kata sandi baru</label>
            <div className="password-wrap relative">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                disabled={isLoading}
              />
              <button
                type="button"
                className={passwordToggleClass}
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                aria-pressed={showPassword}
                disabled={isLoading}
              >
                <EyeMark hidden={showPassword} />
              </button>
            </div>
          </div>
          <button type="submit" className={authSubmitClass} disabled={isLoading}>
            {isLoading ? "Memperbarui…" : "Perbarui kata sandi"}
          </button>
        </form>

        <p className="support-copy mx-0 mb-0 mt-[20px] text-center text-[13px] leading-[20px] text-ink-muted">
          <Link href="/login">Kembali ke halaman masuk</Link>
        </p>
      </div>
    </main>
  );
}
