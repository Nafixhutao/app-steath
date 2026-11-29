import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { identityOf } from "@/lib/identity";
import { AdminShell } from "@/features/admin/components/admin-shell";
import { AdminScrollReset } from "./admin-scroll-reset";

/**
 * Server-side admin gate: resolves the session and redirects a signed-out
 * visitor or a non-admin before the admin chrome renders. Wrapped in
 * Suspense so the shell streams instead of blocking the prerender. The shell
 * is the ported stealth-forge AdminShell, so every admin page shares its
 * exact chrome.
 */
async function AdminGateContent({ children }: Readonly<{ children: React.ReactNode }>) {
  const identity = identityOf((await getSession(await headers()))?.user);
  if (identity.kind === "tenant") {
    redirect("/dashboard");
  }
  if (identity.kind !== "platformAdmin") {
    redirect("/");
  }

  // Cloudflare-style chrome is a presentation choice applied from the call
  // site. The Forge AdminShell stays byte-identical (ADR-0008).
  return (
    <div className="cf-admin">
      <AdminScrollReset />
      <AdminShell>{children}</AdminShell>
    </div>
  );
}

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <Suspense fallback={null}>
      <AdminGateContent>{children}</AdminGateContent>
    </Suspense>
  );
}
