export type OrganizationIdentity = {
  name: string;
};

export type UserIdentity = {
  name: string;
  role: string;
  email?: string | null;
  image?: string | null;
};

export const defaultOrganization: OrganizationIdentity = {
  name: "",
};

export const defaultUser: UserIdentity = {
  name: "",
  role: "Member",
};

/**
 * The Organization the console should treat as active.
 *
 * Better Auth's list order is unspecified, while the sign-up trigger creates the
 * personal Organization first. Falling back to `organizations[0]` therefore can
 * activate a different Organization than the server considers the oldest one.
 * Resolve by the explicit active id first, then by `createdAt` ascending, with
 * the id as a stable tie-breaker.
 */
export function resolveActiveOrganization<
  T extends { id: string; createdAt?: Date | string | null },
>(
  organizations: readonly T[] | null | undefined,
  activeOrganizationId: string | null | undefined,
): T | undefined {
  if (!organizations?.length) return undefined;

  const matched = activeOrganizationId
    ? organizations.find((organization) => organization.id === activeOrganizationId)
    : undefined;
  if (matched) return matched;

  return [...organizations].sort((left, right) => {
    const leftTime = left.createdAt ? new Date(left.createdAt).getTime() : 0;
    const rightTime = right.createdAt ? new Date(right.createdAt).getTime() : 0;
    if (leftTime !== rightTime) return leftTime - rightTime;
    return left.id.localeCompare(right.id);
  })[0];
}

export function getInitials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);

  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase();

  return `${words[0].slice(0, 1)}${words[words.length - 1].slice(0, 1)}`.toUpperCase();
}
