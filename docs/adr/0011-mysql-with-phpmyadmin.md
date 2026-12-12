# MySQL as a second engine, with phpMyAdmin

Supersedes [ADR-0006](0006-postgresql-only.md).

> **Most of the decisions below have been superseded by [ADR-0012](0012-shared-database-servers.md).** A Database is no longer a per-Database container, phpMyAdmin is no longer a per-Database sidecar, and the Public Database Proxy no longer exists for any engine. What still holds: MySQL 8 as a second engine, the engine locked at provisioning time, and dump/restore per engine.

ADR-0006 chose PostgreSQL only so the platform had one provisioning pattern, one kind of backup, and one upgrade path. That held until a real need appeared: PHP applications and MySQL-based admin panels cannot use the platform Database at all, and not every user is willing to move their application to PostgreSQL just for hosting.

This decision adds **MySQL 8** as a second engine chosen at provisioning time:

- **The engine is locked on a Database.** The data directory, readiness probe, password rotation statement, and dump tool differ between engines. Converting in place means copying all the data with a risk of loss, so the engine never changes after a Database is created. Changing the engine = delete and provision again, and that choice is explicit in the dashboard.
- **MySQL does not use the Public Database Proxy.** The existing proxy forwards a raw TLS stream and relies on PostgreSQL negotiating TLS itself (ADR-0007). MySQL has its own protocol and TLS negotiation, so that proxy cannot be used as is. Instead of building a MySQL proxy, every MySQL Database gets **phpMyAdmin** as a companion container on the same Project network — reached through the alias `db`, not a host port, and routed on the Platform Domain like a Platform Subdomain. The public proxy is therefore rejected with `409 database_proxy_unsupported` for MySQL Databases; phpMyAdmin is the only way in from outside.

Accepted consequences:

- Two container profiles, two dump tools (`pg_dump` custom format vs `mysqldump` plain SQL), two rotation statements.
- MySQL restore cannot be atomic: MySQL has no `RENAME DATABASE`, so the dump is validated in a temporary database first, then applied to the real one. PostgreSQL restore stays atomic as before.
- phpMyAdmin is an extra container per MySQL Database (0.25 CPU, 256 MB), and the only platform container that gets capabilities (`CHOWN`, `DAC_OVERRIDE`, `NET_BIND_SERVICE`, `SETGID`, `SETUID`) because Apache binds port 80 and then drops to `www-data`.
