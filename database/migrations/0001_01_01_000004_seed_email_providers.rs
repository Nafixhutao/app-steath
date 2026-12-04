use laravel::db::AnyTransaction;

/// The schema dump carries `email_provider`'s table but not the two provider rows that
/// migration 0026 inserted, and `mailer::pick_provider` needs at least one enabled row to
/// consider. Seed them idempotently so a database built either from the dump or from the
/// legacy migrations ends up in the same state.
pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.query(
        r#"INSERT INTO "email_provider" ("provider", "priority", "monthlyLimit", "dailyLimit")
           VALUES ('resend', 1, 3000, 100), ('mailjet', 2, 6000, 200)
           ON CONFLICT ("provider") DO NOTHING"#,
    )
    .statement()
    .await?;

    Ok(())
}
