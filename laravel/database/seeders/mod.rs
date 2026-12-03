use laravel::db::seeder;

/// The spike reads the restored Better Auth data, so seeding would collide with real rows.
#[seeder(default, without_events)]
pub async fn database() -> laravel::Result<()> {
    Ok(())
}
