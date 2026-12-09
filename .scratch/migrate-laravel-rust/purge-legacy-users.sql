-- Cutover: delete every legacy Better Auth user together with its tenants.
--
-- Product decision: the Better Auth scrypt hash is not migrated to bcrypt. The legacy
-- users are deleted, and the Laravel application starts with new accounts (bcrypt) via
-- /register.
--
-- Run once against the production database inside the maintenance window, before
-- `laravel migrate` adds the password/remember_token columns. The full backup lives at
-- /home/ubuntu/stealth-migration-backup/stealth_hosting.sql.gz.
--
-- The old schema has no foreign keys, so the TRUNCATE order does not matter, but
-- CASCADE is used to stay safe if constraints are ever added.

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

-- Kept: node, node_host_metric, email_provider, oauth_provider_config,
-- assistant_provider, migrations, platform_schema_migrations.
