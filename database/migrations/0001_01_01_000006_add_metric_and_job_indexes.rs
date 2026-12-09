use laravel::db::AnyTransaction;

/// Aligns the indexes with the queries the Worker and the Scheduler actually run.
///
/// `job::claim` filters `status = 'queued' AND "runAt" <= now()` and orders by
/// `"createdAt"`, but `idx_job_claimable` only covered `"runAt"`, so PostgreSQL
/// had to sort every candidate batch. The replacement keeps the partial
/// predicate and carries `"createdAt"`, which lets the planner read the oldest
/// claimable Job straight off the index.
///
/// The metric tables are pruned hourly by `"capturedAt" < now() - interval '24
/// hours'`. `admin_db_metric` and `admin_redis_metric` already index that column;
/// `usage_snapshot` and `node_host_metric` did not, so every prune pass scanned
/// them in full.
pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.query(r#"DROP INDEX IF EXISTS idx_job_claimable"#)
        .statement()
        .await?;
    tx.query(
        r#"CREATE INDEX IF NOT EXISTS idx_job_claimable
           ON "job" ("status", "createdAt") WHERE "status" = 'queued'"#,
    )
    .statement()
    .await?;

    tx.query(r#"CREATE INDEX IF NOT EXISTS idx_usage_snapshot_captured ON "usage_snapshot" ("capturedAt")"#)
        .statement()
        .await?;
    tx.query(r#"CREATE INDEX IF NOT EXISTS idx_node_host_metric_captured ON "node_host_metric" ("capturedAt")"#)
        .statement()
        .await?;

    Ok(())
}
