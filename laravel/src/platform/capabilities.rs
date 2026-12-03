/// What a Member may do, derived once from Better Auth's role string.
///
/// Better Auth stores one or more roles as a comma-separated string (`"admin,member"`),
/// so a plain string comparison would miss `"admin"` inside `"admin,member"`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Capability {
    /// Read, deploy, and stream logs. Every Member may.
    Use,
    /// Create, change, and delete resources. Owner and admin may.
    Manage,
    /// Transfer the Organization, remove members, delete it. Only owner may.
    Owner,
}

pub fn allows(role: &str, capability: Capability) -> bool {
    role.split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .any(|entry| match capability {
            Capability::Use => matches!(entry, "owner" | "admin" | "member"),
            Capability::Manage => matches!(entry, "owner" | "admin"),
            Capability::Owner => entry == "owner",
        })
}

pub fn is_owner(role: &str) -> bool {
    allows(role, Capability::Owner)
}

pub fn can_manage(role: &str) -> bool {
    allows(role, Capability::Manage)
}
