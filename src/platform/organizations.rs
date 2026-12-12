use laravel::db;
use laravel::errors::Status;

use laravel::model::create;

use crate::models::Member;
use crate::platform::{audit, projects};

const MAX_NAME_LENGTH: usize = 100;

#[derive(Debug, thiserror::Error, Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidOrganization(pub String);

#[derive(Debug, thiserror::Error, Status)]
#[error("Only the owner can delete the Organization.")]
#[status(403)]
pub struct OwnerOnly;

#[derive(Debug, thiserror::Error, Status)]
#[error("Type the Organization name exactly to confirm.")]
#[status(422)]
pub struct ConfirmationMismatch;

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidOrganization(message.into()))
}

pub fn normalize_name(value: &str) -> laravel::Result<String> {
    let name = value.trim();
    if name.is_empty() {
        return Err(invalid("The Organization name is required."));
    }
    if name.chars().count() > MAX_NAME_LENGTH {
        return Err(invalid(format!(
            "The Organization name must be at most {MAX_NAME_LENGTH} characters."
        )));
    }

    Ok(name.to_owned())
}

pub async fn rename(organization_id: &str, name: &str) -> laravel::Result<String> {
    let name = normalize_name(name)?;
    let id = organization_id;

    db::query!(r#"UPDATE "organization" SET "name" = {name} WHERE "id" = {id}"#)
        .update()
        .await?;

    Ok(name)
}

pub struct DeletedOrganization {
    pub id: String,
    pub name: String,
}

/// Deletes the Organization after the Owner types its exact name. The session
/// choice is cleared by the caller, because the row it points at is gone.
pub async fn delete(
    organization_id: &str,
    actor_user_id: &str,
    confirmation: &str,
) -> laravel::Result<DeletedOrganization> {
    let organization_id = organization_id.to_owned();
    let actor_user_id = actor_user_id.to_owned();
    let actor_for_audit = actor_user_id.clone();
    let confirmation = confirmation.trim().to_owned();

    let deleted = db::transaction(async move |_| {
        #[derive(laravel::db::FromRow)]
        struct RoleRow {
            role: String,
        }

        let role = db::query!(
            r#"SELECT "role" FROM "member"
               WHERE "organizationId" = {organization_id} AND "userId" = {actor_user_id}
               FOR UPDATE"#
        )
        .select_one_as::<RoleRow>()
        .await?;

        let is_owner = role
            .map(|row| row.role.split(',').any(|part| part.trim() == "owner"))
            .unwrap_or(false);
        if !is_owner {
            return Err(OwnerOnly.into());
        }

        #[derive(laravel::db::FromRow)]
        struct NameRow {
            name: String,
        }

        let organization = db::query!(r#"SELECT "name" FROM "organization" WHERE "id" = {organization_id} FOR UPDATE"#)
            .select_one_as::<NameRow>()
            .await?
            .ok_or_else(|| laravel::Error::msg("Organization not found."))?;

        if confirmation != organization.name {
            return Err(ConfirmationMismatch.into());
        }

        // The database trigger protects the last owner; deleting the whole
        // Organization must be allowed explicitly.
        db::query!(r#"SELECT set_config('platform.allow_owner_removal', 'true', true)"#)
            .statement()
            .await?;

        #[derive(laravel::db::FromRow)]
        struct ProjectIdRow {
            id: String,
        }

        let id = &organization_id;
        let project_ids = db::query!(r#"SELECT "id" FROM "project" WHERE "organizationId" = {id}"#)
            .select_as::<ProjectIdRow>()
            .await?
            .into_iter()
            .map(|row| row.id)
            .collect::<Vec<_>>();
        let resources = projects::snapshot_node_resources(&project_ids).await?;

        db::query!(
            r#"UPDATE "session" SET "activeOrganizationId" = NULL
               WHERE "activeOrganizationId" = {id}"#
        )
        .update()
        .await?;
        db::query!(r#"DELETE FROM "invitation" WHERE "organizationId" = {id}"#)
            .delete()
            .await?;
        db::query!(r#"DELETE FROM "member" WHERE "organizationId" = {id}"#)
            .delete()
            .await?;
        db::query!(r#"DELETE FROM "organization" WHERE "id" = {id}"#)
            .delete()
            .await?;

        Ok((
            DeletedOrganization {
                id: organization_id,
                name: organization.name,
            },
            resources,
        ))
    })
    .await?;

    let (deleted, resources) = deleted;
    projects::cleanup_node_resources(resources).await?;

    // The Organization's audit trail cascades with it, so one platform record
    // keeps who deleted it and what it was called.
    audit::record_platform(
        "platform.organization_deleted",
        &actor_for_audit,
        serde_json::json!({ "organizationId": deleted.id, "name": deleted.name }),
    )
    .await?;

    Ok(deleted)
}

/// The Organizations a User can switch between, newest membership last so the
/// active one is easy to spot.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationSummary {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub role: String,
    pub member_count: i64,
    pub project_count: i64,
}

pub async fn list_for_user(user_id: &str) -> laravel::Result<Vec<OrganizationSummary>> {
    #[derive(laravel::db::FromRow)]
    struct Row {
        id: String,
        name: String,
        slug: String,
        role: String,
        #[db(rename = "memberCount")]
        member_count: i64,
        #[db(rename = "projectCount")]
        project_count: i64,
    }

    let rows = db::query!(
        r#"SELECT o."id", o."name", o."slug", m."role",
                  (SELECT count(*) FROM "member" x WHERE x."organizationId" = o."id") AS "memberCount",
                  (SELECT count(*) FROM "project" p WHERE p."organizationId" = o."id") AS "projectCount"
           FROM "organization" o JOIN "member" m ON m."organizationId" = o."id"
           WHERE m."userId" = {user_id}
           ORDER BY o."createdAt""#
    )
    .select_as::<Row>()
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| OrganizationSummary {
            id: row.id,
            name: row.name,
            slug: row.slug,
            role: row.role,
            member_count: row.member_count,
            project_count: row.project_count,
        })
        .collect())
}

/// Creates an Organization with the caller as its only Owner and returns its
/// id so the caller can switch straight to it. The slug gets a short suffix from
/// the generated id so two Organizations can share a name without fighting over
/// the unique index.
pub async fn create(user_id: &str, name: &str) -> laravel::Result<String> {
    let name = normalize_name(name)?;
    let id = laravel::str::uuid().to_string();
    let suffix = &id[..8];
    let base = crate::platform::slug::slugify(&name);
    let slug = if base.is_empty() {
        format!("organization-{suffix}")
    } else {
        let base = base.trim_end_matches('-');
        let limited = if base.len() + 9 > crate::platform::slug::MAX_SLUG_LENGTH {
            &base[..crate::platform::slug::MAX_SLUG_LENGTH - 9]
        } else {
            base
        };
        format!("{limited}-{suffix}")
    };

    let name_for_row = name.clone();
    let user_id = user_id.to_owned();
    let slug_for_row = slug.clone();
    let id_for_row = id.clone();
    let _ = slug;

    db::transaction(async move |_| {
        #[derive(laravel::db::FromRow)]
        struct Created {
            id: String,
        }

        let created = db::query!(
            r#"INSERT INTO "organization" ("id", "name", "slug", "createdAt")
               VALUES ({id_for_row}, {name_for_row}, {slug_for_row}, now())
               RETURNING "id""#
        )
        .insert_returning_as::<Created>()
        .await?
        .ok_or_else(|| laravel::Error::msg("The Organization was not saved."))?;

        create!(Member {
            id: laravel::str::uuid().to_string(),
            organization_id: created.id.clone(),
            user_id: user_id.clone(),
            role: "owner".to_owned(),
        })
        .await?;

        Ok(created.id)
    })
    .await
}
