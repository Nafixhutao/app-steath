/**
 * The Platform Admin allowlist, without the session machinery.
 *
 * This module has no imports so both the auth configuration (which decides at
 * sign-up whether an email is an admin) and the access check can read the same
 * answer without an import cycle through `lib/auth`.
 */

/** The configured admin emails, normalized for comparison. */
export function platformAdminEmails(): string[] {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email !== "");
}

export function isPlatformAdminEmail(email: string | null | undefined): boolean {
  if (!email) {
    return false;
  }

  return platformAdminEmails().includes(email.trim().toLowerCase());
}
