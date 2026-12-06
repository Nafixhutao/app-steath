mod inspire;
mod worker;

use laravel::schedule::{self, Schedule};

use crate::platform::{auto_deploy, backups, mailer, metrics, restores, usage};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.command("inspire").hourly();

    // Transactional mail is queued before it is delivered; this pass owns the
    // provider call so a crash never loses a message.
    schedule
        .call(|| async {
            match mailer::process_batch().await {
                Ok((sent, retried, failed)) if sent + retried + failed > 0 => {
                    tracing::info!(sent, retried, failed, "processed the email outbox");
                }
                Ok(_) => {}
                Err(error) => tracing::error!(%error, "could not process the email outbox"),
            }
        })
        .every_thirty_seconds()
        .name("mail:outbox")
        .without_overlapping();

    // The spec fixes the daily Backup run at 02.00 UTC. Re-running the scheduler
    // on the same day is a no-op because each target already has a Backup.
    schedule
        .call(|| async {
            match backups::schedule_daily_backups().await {
                Ok(scheduled) => tracing::info!(scheduled, "scheduled daily backups"),
                Err(error) => tracing::error!(%error, "could not schedule daily backups"),
            }
        })
        .daily_at("02:00")
        .name("backup:daily")
        .without_overlapping();

    // Seven-day retention: remove the object first, then the metadata row.
    schedule
        .call(|| async {
            match backups::prune_backups().await {
                Ok(removed) => tracing::info!(removed, "pruned expired backups"),
                Err(error) => tracing::error!(%error, "could not prune expired backups"),
            }
        })
        .daily_at("03:00")
        .name("backup:prune")
        .without_overlapping();

    // Anything a dead worker left in flight is orphaned; fail it so the unique
    // active-target index does not block later Restores forever.
    schedule
        .call(|| async {
            match restores::recover_stale_restores().await {
                Ok(recovered) => tracing::info!(recovered, "recovered stale restores"),
                Err(error) => tracing::error!(%error, "could not recover stale restores"),
            }
        })
        .hourly()
        .name("restore:recover")
        .without_overlapping();

    // A push is not a webhook here: public repositories grant no access, so the
    // schedule asks each auto-deploy Service for its branch head every minute.
    schedule
        .call(|| async {
            match auto_deploy::poll().await {
                Ok(counts) if counts.triggered > 0 || counts.failed > 0 => tracing::info!(
                    checked = counts.checked,
                    triggered = counts.triggered,
                    failed = counts.failed,
                    "auto deploy pass finished"
                ),
                Ok(_) => {}
                Err(error) => tracing::error!(%error, "auto deploy pass failed"),
            }
        })
        .every_minute()
        .name("deploy:auto")
        .without_overlapping();

    // One sample per minute keeps the Overview charts smooth; host metrics are
    // read from the Agent, admin metrics from PostgreSQL and Redis themselves.
    schedule
        .call(|| async {
            match metrics::collect_node_metrics().await {
                Ok(stored) if stored > 0 => tracing::info!(stored, "stored host metrics"),
                Ok(_) => {}
                Err(error) => tracing::error!(%error, "could not store host metrics"),
            }
            if let Err(error) = metrics::record_admin_db_metrics().await {
                tracing::error!(%error, "could not sample the admin database metrics");
            }
            match metrics::record_admin_redis_metrics().await {
                Ok(true) => {}
                Ok(false) => {}
                Err(error) => tracing::error!(%error, "could not sample the admin Redis metrics"),
            }
            if let Err(error) = usage::collect_snapshots().await {
                tracing::error!(%error, "could not collect organization usage snapshots");
            }
        })
        .every_minute()
        .name("metrics:sample")
        .without_overlapping();

    // Host and admin samples share the same 24-hour retention window.
    schedule
        .call(|| async {
            match metrics::prune().await {
                Ok(removed) if removed > 0 => tracing::info!(removed, "pruned expired metric rows"),
                Ok(_) => {}
                Err(error) => tracing::error!(%error, "could not prune expired metric rows"),
            }
        })
        .hourly()
        .name("metrics:prune")
        .without_overlapping();
}
