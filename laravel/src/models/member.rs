use laravel::auth::policy;
use laravel::model::model;
use laravel::time::Timestamp;

use crate::models::User;
use crate::platform::capabilities::{Capability, allows};

#[model(table = "member")]
pub struct Member {
    pub id: String,
    #[column("organizationId")]
    pub organization_id: String,
    #[column("userId")]
    pub user_id: String,
    pub role: String,
    #[column("createdAt")]
    pub created_at: Timestamp,
}

pub struct MemberPolicy;

#[policy]
impl MemberPolicy {
    /// Reading, deploying, and streaming logs inside the Organization.
    pub fn use_(user: &User, member: &Member) -> bool {
        member.user_id == user.id && allows(&member.role, Capability::Use)
    }

    /// Creating, changing, or deleting Services and other resources.
    pub fn manage(user: &User, member: &Member) -> bool {
        member.user_id == user.id && allows(&member.role, Capability::Manage)
    }

    /// Transferring the Organization, removing members, deleting it.
    pub fn owner(user: &User, member: &Member) -> bool {
        member.user_id == user.id && allows(&member.role, Capability::Owner)
    }
}
