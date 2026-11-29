import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/password-reset-forms";

export const metadata: Metadata = {
  title: "Atur ulang kata sandi · Stealth Hosting",
  description: "Minta tautan reset kata sandi untuk akun Stealth Hosting Anda.",
};

/** Step one of the reset flow: generate the one-hour reset link for an email. */
export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
