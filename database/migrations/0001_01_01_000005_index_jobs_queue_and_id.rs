use laravel::db::AnyConnection;

/// Laravel for Rust 0.2.0 changes the `jobs` table index from a single-column
/// index on `queue` to a composite `(queue, id)` index for faster ordered
/// PostgreSQL queue polling. The application uses the database queue in
/// production, so align the existing table with the new shape. `CONCURRENTLY`
/// keeps the worker polling while the index builds, and `IF NOT EXISTS` makes
/// the migration safe to re-run against a database that already has it. This
/// statement cannot run inside a transaction, hence `&AnyConnection`.
pub async fn migrate(tx: &AnyConnection) -> laravel::Result<()> {
    tx.query(
        r#"CREATE INDEX CONCURRENTLY IF NOT EXISTS jobs_queue_id_index ON jobs ("queue", "id")"#,
    )
    .statement()
    .await?;

    Ok(())
}
