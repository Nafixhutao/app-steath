# One shared database server per engine

Supersedes [ADR-0006](0006-postgresql-only.md) and [ADR-0011](0011-mysql-with-phpmyadmin.md); changes [ADR-0007](0007-database-private-by-default.md).

This tier is free, so each Database must not get its own container. The previous model gave every Database its own container, Volume, and network — for PostgreSQL, plus an nginx container for the proxy and a phpMyAdmin container for MySQL. One node with a few Projects used up RAM before anything was actually used, and the per-Database cost made the free tier impossible to sustain.

This decision turns a Database into **a schema inside one shared server per engine**:

- **One server per engine, for the whole node.** There is one `stealth-pgdb` (PostgreSQL 16) and one `stealth-mysql` (MySQL 8.4). Both live on the `stealth_default` network, have their own Volume, and are attached to the network of every Project that has a Database with the alias `db`. One Database = one schema and one role inside that server; no container, Volume, or network per Database.
- **Schema and role names are derived from the id.** `databaseObjectNames(id)` produces `db_<24 characters>` and `u_<24 characters>`, where the 24 characters are the id without hyphens. The 24 limit was chosen because MySQL limits user names to 32 characters. The Control Plane and the Node Agent use the same formula, so both always point at the same objects without asking each other.
- **Isolation through grants, not containers.** A role only gets rights on its own schema, so other Databases on the same server are unreadable. PostgreSQL uses `REVOKE ALL ON DATABASE ... FROM PUBLIC`; MySQL uses `GRANT ... ON <schema>.*`.
- **The Public Database Proxy is shut down for every engine.** A single TCP listener forwards to one port serving every tenant, so publishing one Database without publishing the others is impossible. The endpoint now always answers `409 database_proxy_unsupported`, and leftover listeners from the old model are torn down. Outside access only goes through a Service in the same Project.
- **phpMyAdmin becomes one container for the whole node** (`stealth-pma`, alias `pma`), not a sidecar per Database. Every MySQL Database is reached through the same address with its own credentials.
- **Quota is enforced by locking the role**, not by stopping a container — because there is no container to stop. Exceeding the storage limit makes the role `ALTER USER ... ACCOUNT LOCK` (MySQL) or `NOLOGIN` (PostgreSQL).
- **The Control Plane keeps its own database.** `stealth-postgres` is not reused as a tenant server; if it were, the platform's internal database would attach to every Project network.

Accepted consequences:

- One wasteful Database can disturb its neighbors on the same server. The storage limit is enforced per schema, but the server's CPU and memory are shared.
- Backup and restore run per schema inside the shared server, not per container: `mysqldump` with `--single-transaction --no-tablespaces` for MySQL, `pg_dump` custom format for PostgreSQL. MySQL restore is still not atomic because MySQL has no `RENAME DATABASE`.
- Deleting a Database only deletes its schema and role; the server stays alive for other tenants.
- There is no way in from the internet anymore. This tightening is deliberate: the proxy was the only reason per-Database containers existed, and keeping it would mean keeping the cost we wanted to remove.
