use laravel::db::AnyTransaction;

/// The migrated application signs users in from the Better Auth `"user"` table, so it does not
/// create a second `users` table. The session guard still needs its own `sessions` table, and the
/// legacy `"user"."id"` is text, so `user_id` is text instead of the default big integer.
pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("sessions", |table| {
            table.string("id").primary();
            table.text("user_id").nullable().index();
            table.string("ip_address").length(45).nullable();
            table.text("user_agent").nullable();
            table.long_text("payload");
            table.timestamp("last_activity").index();
        })
        .await
}
