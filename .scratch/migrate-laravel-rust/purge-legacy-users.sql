-- Cutover: hapus seluruh user lama Better Auth beserta tenant-nya.
--
-- Keputusan produk: hash scrypt Better Auth tidak dimigrasikan ke bcrypt. User lama
-- dihapus, dan aplikasi Laravel mulai dengan akun baru (bcrypt) lewat /register.
--
-- Jalankan sekali pada database produksi di dalam maintenance window, sebelum
-- `laravel migrate` menambahkan kolom password/remember_token. Backup penuh ada di
-- /home/ubuntu/stealth-migration-backup/stealth_hosting.sql.gz.
--
-- Schema lama tidak punya foreign key, jadi urutan TRUNCATE tidak penting, tetapi
-- CASCADE dipakai agar aman bila kelak ada constraint.

BEGIN;

TRUNCATE TABLE
    abuse_report,
    abuse_report_rate_limit,
    account,
    admin_assistant_conversation,
    admin_assistant_message,
    admin_assistant_model_speed,
    admin_assistant_usage,
    admin_db_metric,
    admin_incident,
    admin_incident_event,
    admin_redis_metric,
    audit_event,
    backup,
    build_log,
    cache,
    cache_locks,
    custom_domain,
    database,
    database_proxy,
    deployment,
    email_outbox,
    environment_variable,
    failed_jobs,
    invitation,
    job,
    job_batch_jobs,
    job_batches,
    jobs,
    member,
    organization,
    project,
    restore,
    scan_finding,
    service,
    service_env_dependency,
    session,
    sessions,
    storage_bucket,
    usage_snapshot,
    "user",
    verification,
    volume
CASCADE;

COMMIT;

-- Tetap disimpan: node, node_host_metric, email_provider, oauth_provider_config,
-- assistant_provider, migrations, platform_schema_migrations.
