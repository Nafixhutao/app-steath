use laravel::db::AnyTransaction;

/// The session guard reads a user's password hash and remember token from the user row.
/// Better Auth kept the hash in `account`, and the migrated application deletes those
/// legacy rows, so the two columns Laravel needs are added to `"user"`.
pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("user", |table| {
            table.text("password").nullable();
            table.remember_token();
        })
        .await
}
