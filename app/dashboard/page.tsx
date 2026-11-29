"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useActiveOrganization } from "@/lib/auth-client";

export default function DashboardPage() {
  const router = useRouter();
  const { data: organization, isPending } = useActiveOrganization();

  useEffect(() => {
    if (isPending) return;
    if (organization?.id) {
      router.replace("/dashboard/projects");
    } else {
      router.replace("/dashboard/organizations");
    }
  }, [isPending, organization, router]);

  return (
    <div className="flex min-h-[50vh] items-center justify-center" role="status">
      <p className="text-[13px] text-ink-muted">Membuka Project…</p>
    </div>
  );
}
