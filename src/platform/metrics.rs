use laravel::db;
use laravel::redis;

use crate::models::Node;
use crate::platform::node_agent::{self, Reply};

/// Asks every live node for its own CPU, memory, and disk sample and stores one
/// `node_host_metric` row per node. A node that cannot be reached is skipped: a
/// dead Agent shows up as a gap on the dashboard, not as a failed pass.
pub async fn collect_node_metrics() -> laravel::Result<usize> {
    let nodes = db::query!(
        r#"SELECT * FROM "node"
           WHERE "lastSeenAt" IS NOT NULL
             AND "lastSeenAt" > now() - interval '90 seconds'
           ORDER BY "createdAt""#
    )
    .select_as::<Node>()
    .await?;

    let mut stored = 0;
    for node in nodes {
        let sample = match node_agent::read_host_metrics(&node).await {
            Reply::Accepted(metrics) => metrics.current,
            Reply::Refused(status) => {
                tracing::debug!(node = %node.name, status, "host metrics: agent refused the sample");
                continue;
            }
            Reply::Unreachable => {
                tracing::debug!(node = %node.name, "host metrics: agent unreachable");
                continue;
            }
        };

        let node_id = &node.id;
        let captured_at = &sample.captured_at;
        let cpu = sample.cpu_percent;
        let memory_used = sample.memory_used_mb as i32;
        let memory_total = sample.memory_total_mb as i32;
        let storage_used = sample.storage_used_mb as i32;
        let storage_total = sample.storage_total_mb as i32;

        db::query!(
            r#"INSERT INTO "node_host_metric"
                 ("nodeId", "cpuPercent", "memoryUsedMb", "memoryTotalMb",
                  "storageUsedMb", "storageTotalMb", "capturedAt")
               VALUES ({node_id}, ({cpu}::float8)::numeric(5,2), {memory_used}, {memory_total},
                       {storage_used}, {storage_total}, {captured_at}::timestamptz)"#
        )
        .insert()
        .await?;

        stored += 1;
    }

    Ok(stored)
}

/// Samples PostgreSQL's own statistics into `admin_db_metric`, matching the
/// columns the Admin Overview and the Console Assistant read back.
pub async fn record_admin_db_metrics() -> laravel::Result<()> {
    db::query!(
        r#"INSERT INTO "admin_db_metric"
             ("connections", "maxConnections", "activeQueries",
              "cacheHitRatioKnown", "cacheHitRatioPercent", "transactionsPerSec",
              "queryLatencyMs", "replicationStandbys", "databaseSizeBytes",
              "uptimeSeconds")
           SELECT
             (SELECT count(*)::int FROM pg_stat_activity),
             current_setting('max_connections')::int,
             (SELECT count(*)::int FROM pg_stat_activity WHERE state = 'active'),
             coalesce((
               SELECT sum("blks_hit") + sum("blks_read") > 0
               FROM pg_stat_database WHERE datname = current_database()
             ), false),
             coalesce((
               SELECT round(
                 100.0 * sum("blks_hit") /
                   greatest(sum("blks_hit") + sum("blks_read"), 1),
                 2
               )
               FROM pg_stat_database WHERE datname = current_database()
             ), 0),
             0,
             0,
             (SELECT count(*)::int FROM pg_stat_replication),
             (SELECT pg_database_size(current_database())),
             (SELECT extract(epoch FROM now() - pg_postmaster_start_time()))"#
    )
    .insert()
    .await?;

    Ok(())
}

/// Samples Redis over `REDIS_URL`. Without it this is a no-op so the Assistant
/// keeps reporting `reachable: false` instead of inventing numbers.
pub async fn record_admin_redis_metrics() -> laravel::Result<bool> {
    let Some(url) = std::env::var("REDIS_URL").ok().filter(|url| !url.trim().is_empty()) else {
        return Ok(false);
    };

    let connection = match redis::default_connection() {
        Ok(connection) => connection,
        Err(error) => {
            tracing::debug!(%error, "redis metrics: could not build the connection");
            return Ok(false);
        }
    };

    let info: String = match connection.command("INFO").await {
        Ok(info) => info,
        Err(error) => {
            tracing::debug!(%error, %url, "redis metrics: INFO failed");
            return Ok(false);
        }
    };
    let keys: i64 = connection.command("DBSIZE").await.unwrap_or(0);

    let stats = parse_info(&info);
    let number = |key: &str, fallback: i64| -> i64 {
        stats
            .iter()
            .find(|(name, _)| *name == key)
            .and_then(|(_, value)| value.parse::<i64>().ok())
            .unwrap_or(fallback)
    };

    let connections = number("connected_clients", 0) as i32;
    let max_clients = number("maxclients", 10_000) as i32;
    let memory_used = number("used_memory", 0);
    let memory_max = number("maxmemory", 0);
    let uptime = number("uptime_in_seconds", 0) as f64;

    db::query!(
        r#"INSERT INTO "admin_redis_metric"
             ("connections", "maxClients", "opsPerSec", "hitRateKnown",
              "hitRatePercent", "memoryUsedBytes", "memoryMaxBytes", "keys",
              "uptimeSeconds")
           VALUES ({connections}, {max_clients}, 0, false, 0,
                   {memory_used}, {memory_max}, {keys}, ({uptime}::float8)::numeric(12,2))"#
    )
    .insert()
    .await?;

    Ok(true)
}

/// Drops samples older than the 24-hour window the Overview reads.
pub async fn prune() -> laravel::Result<u64> {
    let host = db::query!(
        r#"DELETE FROM "node_host_metric"
           WHERE "capturedAt" < now() - interval '24 hours'"#
    )
    .delete()
    .await?;
    let database = db::query!(
        r#"DELETE FROM "admin_db_metric"
           WHERE "capturedAt" < now() - interval '24 hours'"#
    )
    .delete()
    .await?;
    let cache = db::query!(
        r#"DELETE FROM "admin_redis_metric"
           WHERE "capturedAt" < now() - interval '24 hours'"#
    )
    .delete()
    .await?;
    let usage = db::query!(
        r#"DELETE FROM "usage_snapshot"
           WHERE "capturedAt" < now() - interval '24 hours'"#
    )
    .delete()
    .await?;

    Ok(host + database + cache + usage)
}

/// Redis INFO is `key:value` per line; blank or section lines are ignored.
fn parse_info(info: &str) -> Vec<(&str, &str)> {
    info.lines()
        .filter_map(|line| line.split_once(':'))
        .map(|(key, value)| (key.trim(), value.trim()))
        .filter(|(key, _)| !key.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::parse_info;

    #[test]
    fn reads_redis_info_keys() {
        let info = "# Server\r\nredis_version:7.2.0\r\nconnected_clients:3\r\n\r\n# Memory\r\nused_memory:1024\r\n";
        let stats = parse_info(info);
        assert!(stats.contains(&("connected_clients", "3")));
        assert!(stats.contains(&("used_memory", "1024")));
    }
}
