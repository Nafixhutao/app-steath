/**
 * What a Member may do, derived once from Better Auth's role string.
 *
 * Better Auth stores one or more roles as a comma-separated string (`"admin,member"`).
 * Every console surface used to parse that string itself, so the same question --
 * may this person change resources? -- had a different answer in each file. The
 * raw string stays private here; callers ask a named question instead.
 */

export type MemberCapabilities = {
  isOwner: boolean;
  isAdmin: boolean;
  /** Create, change, and delete Services, Projects, Databases, and Domains. */
  canManage: boolean;
  /** Any Member may start a Deployment; changing resources is the restricted part. */
  canDeploy: boolean;
  /** Invite people and change another Member's role. */
  canInvite: boolean;
  /** Remove another Member. Only an owner may. */
  canRemoveMembers: boolean;
};

export function capabilities(role: string | null | undefined): MemberCapabilities {
  const roles = (role ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  const isOwner = roles.includes("owner");
  const isAdmin = roles.includes("admin");
  const canManage = isOwner || isAdmin;

  return {
    isOwner,
    isAdmin,
    canManage,
    canDeploy: roles.length > 0,
    canInvite: canManage,
    canRemoveMembers: isOwner,
  };
}

/** Renders a role string (`"admin,member"`) as `"Admin, Member"` for the console. */
export function roleLabel(value: string): string {
  return value
    .split(",")
    .map((role) => role.trim())
    .filter(Boolean)
    .map((role) => role.charAt(0).toUpperCase() + role.slice(1))
    .join(", ");
}
