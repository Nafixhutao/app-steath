import { isPlatformAdminEmail } from "@/lib/platform/platform-admin-emails";

/**
 * Who the signed-in User is, decided in one place.
 *
 * A Platform Admin is not a tenant: it has no personal Organization and never
 * enters the user dashboard. Every entry point -- the root gate, sign-in,
 * sign-up, and the dashboard layout -- asks this module instead of comparing
 * emails or assuming a dashboard. The User row carries the same decision in
 * `platformAdmin`, which is what the personal-Organization trigger consults.
 */

export type Identity =
  | { kind: "anonymous" }
  | { kind: "platformAdmin"; userId: string; email: string }
  | { kind: "tenant"; userId: string; email: string };

export function identityOf(user: { id: string; email: string } | null | undefined): Identity {
  if (!user) {
    return { kind: "anonymous" };
  }

  if (isPlatformAdminEmail(user.email)) {
    return { kind: "platformAdmin", userId: user.id, email: user.email };
  }

  return { kind: "tenant", userId: user.id, email: user.email };
}

/**
 * Where a signed-in User belongs. A Platform Admin always lands in `/admin`
 * even when a `returnTo` points at the dashboard, because ADR-0010 gives that
 * account no tenant surface. A tenant keeps the requested destination.
 */
export function landingPath(identity: Identity, returnTo: string | null): string {
  if (identity.kind === "platformAdmin") {
    return "/admin";
  }
  if (identity.kind === "tenant") {
    return returnTo ?? "/dashboard";
  }

  return returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : "/login";
}
