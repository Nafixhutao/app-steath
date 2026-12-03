use laravel::prelude::*;

use crate::models::{Member, Organization, User};

/// The Organization and Member row a request acts for.
pub struct ActiveOrganization {
    pub organization: Organization,
    pub member: Member,
}

/// All Organizations a User belongs to, in the order the dashboard lists them.
pub async fn organizations_of(user: &User) -> laravel::Result<Vec<(Member, Organization)>> {
    let memberships = Member::query()
        .filter(Member::user_id.eq(&user.id))
        .order_by(Member::created_at)
        .get()
        .await?;

    let ids = memberships
        .iter()
        .map(|member| member.organization_id.clone())
        .collect::<Vec<_>>();

    let organizations = Organization::query().filter(Organization::id.is_in(ids)).get().await?;

    let mut pairs = Vec::with_capacity(memberships.len());
    for member in memberships {
        if let Some(organization) = organizations.iter().find(|org| org.id == member.organization_id) {
            pairs.push((member, organization.clone()));
        }
    }

    Ok(pairs)
}

/// Resolves the Organization the visitor is working in.
///
/// The choice lives in the Laravel session, so it survives requests without
/// adding a column to the `sessions` table. A missing or stale choice falls back
/// to the User's first membership.
pub async fn active(user: &User, session: &Session) -> laravel::Result<Option<ActiveOrganization>> {
    let chosen: Option<String> = session.get("active_organization_id");

    let member = match chosen {
        Some(organization_id) => {
            Member::query()
                .filter(Member::user_id.eq(&user.id))
                .filter(Member::organization_id.eq(organization_id))
                .first()
                .await?
        }
        None => None,
    };

    let member = match member {
        Some(member) => Some(member),
        None => {
            Member::query()
                .filter(Member::user_id.eq(&user.id))
                .order_by(Member::created_at)
                .first()
                .await?
        }
    };

    let Some(member) = member else {
        return Ok(None);
    };

    let Some(organization) = Organization::find(&member.organization_id).await? else {
        return Ok(None);
    };

    Ok(Some(ActiveOrganization { organization, member }))
}

/// Resolves the active Organization or stops the request with a 403.
pub async fn require(user: &User, session: &Session) -> laravel::Result<ActiveOrganization> {
    match active(user, session).await? {
        Some(context) => Ok(context),
        None => laravel::abort!(403, "Akun ini tidak punya Organization aktif."),
    }
}

/// Stores the Organization a Member switched to.
pub async fn switch(user: &User, session: &Session, organization_id: &str) -> laravel::Result<bool> {
    let member = Member::query()
        .filter(Member::user_id.eq(&user.id))
        .filter(Member::organization_id.eq(organization_id))
        .first()
        .await?;

    if member.is_none() {
        return Ok(false);
    }

    session.put("active_organization_id", organization_id);
    Ok(true)
}
