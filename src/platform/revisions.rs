use laravel::db;

/// Advances the Service configuration revision so the next Deployment applies the
/// change and the UI can show that a redeploy is pending.
pub async fn bump_revision(service_id: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "service"
           SET "envRevision" = "envRevision" + 1, "updatedAt" = now()
           WHERE "id" = {service_id}"#
    )
    .statement()
    .await?;

    Ok(())
}

/// Bumps every Service in a Project: a Project Database change invalidates the
/// credentials of every container that mounts it.
pub async fn bump_project_revisions(project_id: &str) -> laravel::Result<()> {
    db::query!(
        r#"UPDATE "service" SET "envRevision" = "envRevision" + 1, "updatedAt" = now()
           WHERE "projectId" = {project_id}"#
    )
    .statement()
    .await?;

    Ok(())
}

/// True when any Service in the Project runs a Deployment older than its
/// current revision, which is how the Database panel knows a redeploy is due.
pub async fn project_needs_redeploy(project_id: &str) -> laravel::Result<bool> {
    db::query!(
        r#"SELECT EXISTS (
             SELECT 1 FROM "service" s
             WHERE s."projectId" = {project_id}
               AND EXISTS (
                 SELECT 1 FROM "deployment" rd
                 WHERE rd."serviceId" = s."id" AND rd."status" = 'running'
               )
               AND s."envRevision" > COALESCE((
                 SELECT rd."envRevision" FROM "deployment" rd
                 WHERE rd."serviceId" = s."id" AND rd."status" = 'running'
                 ORDER BY rd."finishedAt" DESC NULLS LAST, rd."id" DESC
                 LIMIT 1
               ), 0)
           ) AS "needsRedeploy""#
    )
    .scalar::<bool>()
    .await
    .map(|value| value.unwrap_or(false))
}
