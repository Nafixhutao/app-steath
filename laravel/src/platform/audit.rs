use crate::models::AuditEvent;

/// Records a tenant-scoped AuditEvent. A system action such as a scheduled
/// Backup has no signed-in actor, so `actor_user_id` may be `None`.
pub async fn record(
    action: &str,
    organization_id: &str,
    actor_user_id: Option<&str>,
    target_user_id: Option<&str>,
    details: serde_json::Value,
) -> laravel::Result<()> {
    laravel::model::create!(AuditEvent {
        organization_id: Some(organization_id.to_owned()),
        actor_user_id: actor_user_id.map(str::to_owned),
        target_user_id: target_user_id.map(str::to_owned),
        action: action.to_owned(),
        details,
    })
    .await?;

    Ok(())
}

/// Platform actions are global and deliberately have no Organization target.
pub async fn record_platform(action: &str, actor_user_id: &str, details: serde_json::Value) -> laravel::Result<()> {
    if !action.starts_with("platform.") {
        return Err(laravel::Error::msg(
            "Platform audit actions must use the platform namespace.",
        ));
    }

    laravel::model::create!(AuditEvent {
        organization_id: None,
        actor_user_id: Some(actor_user_id.to_owned()),
        target_user_id: None,
        action: action.to_owned(),
        details,
    })
    .await?;

    Ok(())
}
