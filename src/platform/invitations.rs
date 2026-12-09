use laravel::db;
use laravel::errors::Status;
use laravel::model::create;
use laravel::str;
use serde::Serialize;

use crate::models::{Invitation, Member, Organization, User};
use crate::platform::audit;

const INVITATION_DAYS: i32 = 7;

#[derive(Clone, Debug, Serialize, laravel::db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct InvitationSummary {
    pub id: String,
    pub email: String,
    pub role: String,
    pub status: String,
    #[db(rename = "expiresAt")]
    pub expires_at: laravel::time::Timestamp,
    #[db(rename = "createdAt")]
    pub created_at: laravel::time::Timestamp,
    #[db(rename = "inviterName")]
    pub inviter_name: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitationView {
    pub id: String,
    pub email: String,
    pub role: String,
    pub organization_name: String,
    pub inviter_name: String,
    pub expired: bool,
    pub accepted: bool,
}

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidInvitation(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("This email is already a Member of the Organization.")]
#[status(409)]
pub struct AlreadyMember;

#[derive(Debug, thiserror::Error, Status)]
#[error("This email already has a pending invitation.")]
#[status(409)]
pub struct AlreadyInvited;

#[derive(Debug, thiserror::Error, Status)]
#[error("The invitation was not found or is no longer valid.")]
#[status(404)]
pub struct InvitationNotFound;

#[derive(Debug, thiserror::Error, Status)]
#[error("This invitation is meant for a different email address.")]
#[status(403)]
pub struct WrongEmail;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidInvitation(message.into()))
}

fn normalize_email(value: &str) -> laravel::Result<String> {
    let email = value.trim().to_lowercase();
    if email.is_empty() || email.len() > 254 || !email.contains('@') || !email.contains('.') {
        return Err(invalid("Enter a valid email address."));
    }
    Ok(email)
}

fn normalize_role(value: Option<&str>) -> laravel::Result<String> {
    let role = value.unwrap_or("member").trim().to_lowercase();
    if role != "admin" && role != "member" {
        return Err(invalid("The invitation role must be \"admin\" or \"member\"."));
    }
    Ok(role)
}

pub async fn list(organization_id: &str) -> laravel::Result<Vec<InvitationSummary>> {
    db::query!(
        r#"SELECT i."id", i."email", COALESCE(i."role", 'member') AS "role", i."status",
                  i."expiresAt", i."createdAt", u."name" AS "inviterName"
           FROM "invitation" i JOIN "user" u ON u."id" = i."inviterId"
           WHERE i."organizationId" = {organization_id} AND i."status" = 'pending'
           ORDER BY i."createdAt" DESC"#
    )
    .select_as::<InvitationSummary>()
    .await
}

pub async fn create_invitation(
    organization_id: &str,
    actor_user_id: &str,
    email: &str,
    role: Option<&str>,
) -> laravel::Result<InvitationSummary> {
    let email = normalize_email(email)?;
    let role = normalize_role(role)?;

    let org_id = organization_id.to_owned();
    let actor_id = actor_user_id.to_owned();
    let invite_email = email.clone();
    let invite_role = role.clone();

    let invitation = db::transaction(async move |_| {
        db::query!(r#"SELECT pg_advisory_xact_lock(hashtext({org_id}))"#)
            .statement()
            .await?;

        let existing = db::query!(
            r#"SELECT 1 FROM "member" m JOIN "user" u ON u."id" = m."userId"
               WHERE m."organizationId" = {org_id} AND lower(u."email") = {invite_email}
               LIMIT 1"#
        )
        .scalar::<i32>()
        .await?;
        if existing.is_some() {
            return Err(AlreadyMember.into());
        }

        let pending = db::query!(
            r#"SELECT 1 FROM "invitation"
               WHERE "organizationId" = {org_id}
                 AND lower("email") = {invite_email} AND "status" = 'pending'
               LIMIT 1"#
        )
        .scalar::<i32>()
        .await?;
        if pending.is_some() {
            return Err(AlreadyInvited.into());
        }

        let id = str::uuid().to_string();
        let days = INVITATION_DAYS;
        db::query!(
            r#"INSERT INTO "invitation"
                 ("id", "organizationId", "email", "role", "status", "expiresAt", "createdAt", "inviterId")
               VALUES ({id}, {org_id}, {invite_email}, {invite_role}, 'pending',
                       now() + make_interval(days => {days}), now(), {actor_id})
               RETURNING *"#
        )
        .insert_returning_as::<Invitation>()
        .await?
        .ok_or_else(|| laravel::Error::msg("The invitation was not saved."))
    })
    .await?;

    audit::record(
        "invitation.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({
            "invitationId": invitation.id,
            "email": invitation.email,
            "role": invitation.role,
        }),
    )
    .await?;

    // Queue the email after the invitation is durable. A mail configuration
    // problem must not undo a membership change the owner can already see.
    let org = organization_id.to_owned();
    let actor = actor_user_id.to_owned();
    let id = invitation.id.clone();
    let email = invitation.email.clone();
    if let Ok(Some((organization_name, inviter_name))) = invitation_email_context(&org, &actor).await
        && let Err(error) =
            crate::platform::mailer::enqueue_invitation(&email, &organization_name, &inviter_name, &id).await
    {
        tracing::warn!(%error, "could not queue the invitation email");
    }

    reload(organization_id, &invitation.id).await
}

async fn invitation_email_context(
    organization_id: &str,
    actor_user_id: &str,
) -> laravel::Result<Option<(String, String)>> {
    #[derive(laravel::db::FromRow)]
    struct Row {
        #[db(rename = "organizationName")]
        organization_name: String,
        #[db(rename = "inviterName")]
        inviter_name: String,
    }

    db::query!(
        r#"SELECT o."name" AS "organizationName", u."name" AS "inviterName"
           FROM "organization" o, "user" u
           WHERE o."id" = {organization_id} AND u."id" = {actor_user_id}"#
    )
    .select_one_as::<Row>()
    .await
    .map(|row| row.map(|row| (row.organization_name, row.inviter_name)))
}

async fn reload(organization_id: &str, invitation_id: &str) -> laravel::Result<InvitationSummary> {
    db::query!(
        r#"SELECT i."id", i."email", COALESCE(i."role", 'member') AS "role", i."status",
                  i."expiresAt", i."createdAt", u."name" AS "inviterName"
           FROM "invitation" i JOIN "user" u ON u."id" = i."inviterId"
           WHERE i."organizationId" = {organization_id} AND i."id" = {invitation_id}"#
    )
    .select_one_as::<InvitationSummary>()
    .await?
    .ok_or_else(|| laravel::Error::from(InvitationNotFound))
}

pub async fn cancel(organization_id: &str, invitation_id: &str, actor_user_id: &str) -> laravel::Result<()> {
    let org = organization_id;
    let id = invitation_id;
    #[derive(laravel::db::FromRow)]
    #[allow(dead_code)]
    struct Deleted {
        id: String,
        email: String,
    }

    let deleted = db::query!(
        r#"DELETE FROM "invitation"
           WHERE "organizationId" = {org} AND "id" = {id} AND "status" = 'pending'
           RETURNING "id", "email""#
    )
    .select_one_as::<Deleted>()
    .await?;

    if deleted.is_none() {
        return Err(InvitationNotFound.into());
    }

    audit::record(
        "invitation.cancelled",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "invitationId": invitation_id }),
    )
    .await?;

    Ok(())
}

pub async fn view(invitation_id: &str) -> laravel::Result<InvitationView> {
    #[derive(laravel::db::FromRow)]
    struct Row {
        id: String,
        email: String,
        role: Option<String>,
        status: String,
        #[db(rename = "expiresAt")]
        expires_at: laravel::time::Timestamp,
        #[db(rename = "organizationName")]
        organization_name: String,
        #[db(rename = "inviterName")]
        inviter_name: String,
    }

    let id = invitation_id;
    let row = db::query!(
        r#"SELECT i."id", i."email", i."role", i."status", i."expiresAt",
                  o."name" AS "organizationName", u."name" AS "inviterName"
           FROM "invitation" i
           JOIN "organization" o ON o."id" = i."organizationId"
           JOIN "user" u ON u."id" = i."inviterId"
           WHERE i."id" = {id}"#
    )
    .select_one_as::<Row>()
    .await?
    .ok_or_else(|| laravel::Error::from(InvitationNotFound))?;

    Ok(InvitationView {
        id: row.id,
        email: row.email,
        role: row.role.unwrap_or_else(|| "member".to_owned()),
        organization_name: row.organization_name,
        inviter_name: row.inviter_name,
        expired: row.expires_at < laravel::time::Timestamp::now(),
        accepted: row.status != "pending",
    })
}

/// Accepts the invitation for `user`, whose email must match the invitation.
/// Returns the Organization the new Member now belongs to.
pub async fn accept(invitation_id: &str, user: &User) -> laravel::Result<(String, String)> {
    let id = invitation_id;
    let email = user.email.to_lowercase();
    let user_id = user.id.clone();

    let (organization_id, organization_name) = db::transaction(async move |_| {
        let invitation = Invitation::query()
            .filter(Invitation::id.eq(id))
            .first()
            .await?
            .ok_or_else(|| laravel::Error::from(InvitationNotFound))?;

        if invitation.status != "pending" || invitation.expires_at < laravel::time::Timestamp::now() {
            return Err(InvitationNotFound.into());
        }
        if invitation.email.to_lowercase() != email {
            return Err(WrongEmail.into());
        }

        let existing_member = Member::query()
            .filter(Member::organization_id.eq(&invitation.organization_id))
            .filter(Member::user_id.eq(&user_id))
            .first()
            .await?;
        if existing_member.is_some() {
            return Err(AlreadyMember.into());
        }

        let role = invitation
            .role
            .clone()
            .filter(|role| role == "admin" || role == "member")
            .unwrap_or_else(|| "member".to_owned());

        let member = create!(Member {
            id: str::uuid().to_string(),
            organization_id: invitation.organization_id.clone(),
            user_id: user_id.clone(),
            role: role.clone(),
        })
        .await?;

        let invitation_id = &invitation.id;
        db::query!(r#"UPDATE "invitation" SET "status" = 'accepted' WHERE "id" = {invitation_id}"#)
            .update()
            .await?;

        let organization = Organization::find(&invitation.organization_id)
            .await?
            .ok_or_else(|| laravel::Error::from(InvitationNotFound))?;

        audit::record(
            "member.joined",
            &invitation.organization_id,
            Some(&user_id),
            Some(&user_id),
            serde_json::json!({
                "invitationId": invitation.id,
                "role": role,
                "memberId": member.id,
            }),
        )
        .await?;

        Ok((organization.id, organization.name))
    })
    .await?;

    Ok((organization_id, organization_name))
}
