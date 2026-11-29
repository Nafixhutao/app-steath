import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { identityOf } from "@/lib/identity";
import { DashboardLayoutFallback, DashboardShell } from "./dashboard-shell";

/**
 * Server-side identity gate: a Platform Admin and a signed-out visitor are
 * decided before the console chrome renders, so neither ever sees a dashboard
 * flash. The client shell still owns Organization state and the overlays.
 */
async function DashboardGate({ children }: { children: React.ReactNode }) {
  const identity = identityOf((await getSession(await headers()))?.user);

  if (identity.kind === "platformAdmin") {
    redirect("/admin");
  }
  if (identity.kind === "anonymous") {
    redirect("/");
  }

  return <DashboardShell>{children}</DashboardShell>;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<DashboardLayoutFallback />}>
      <DashboardGate>{children}</DashboardGate>
    </Suspense>
  );
}
