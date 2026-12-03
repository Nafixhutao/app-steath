//! Shared Database servers.
//!
//! The node runs one MySQL 8 server (`stealth-mysql`) and one PostgreSQL 16
//! server (`stealth-pgdb`) for every tenant. A Project Database is a database
//! plus a role inside one of them, not a container of its own. Isolation lives
//! in the engine: each Database owns a schema name and a role name derived from
//! its id, and the role is granted privileges on its own schema only.
//!
//! Port of `agent/internal/runtime/databases.go`.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use super::caddy::Route;
use super::docker::{
    ContainerInfo, ContainerSpec, LABEL_ALIAS, LABEL_DATABASE_ID, LABEL_HOSTNAME, LABEL_PORT,
    LABEL_TYPE, RESOURCE_TYPE_DATABASE, RESOURCE_TYPE_DATABASE_PHP_MY_ADMIN, VolumeSpec,
};
use super::{
    DATABASE_ENGINE_MYSQL, DATABASE_ENGINE_POSTGRES, DatabasePasswordRequest, DatabaseRequest,
    DatabaseState, MAX_DATABASE_STORAGE_MB, Manager, RuntimeError, RuntimeResult, VolumeMount,
    sanitize_id,
};

pub const DATABASE_VERSION: &str = "16";
pub const DATABASE_VERSION_MYSQL: &str = "8";
pub const DATABASE_ALIAS: &str = "db";
pub const DATABASE_PORT: i32 = 5432;
pub const MYSQL_PORT: i32 = 3306;

pub const SHARED_MYSQL_CONTAINER_NAME: &str = "stealth-mysql";
pub const SHARED_POSTGRES_CONTAINER_NAME: &str = "stealth-pgdb";
pub const SHARED_PHP_MY_ADMIN_CONTAINER_NAME: &str = "stealth-pma";
pub const SHARED_MYSQL_VOLUME: &str = "stealth_mysql_data";
pub const SHARED_POSTGRES_VOLUME: &str = "stealth_pgdb_data";
pub const MYSQL_DATA_MOUNT_PATH: &str = "/var/lib/mysql";
pub const POSTGRES_DATA_MOUNT_PATH: &str = "/var/lib/postgresql/data";

pub(super) const SHARED_POSTGRES_ADMIN: &str = "stealth";
const SHARED_SERVER_MEMORY_MB: i64 = 512;
const SHARED_SERVER_CPU: f64 = 0.5;

pub const SHARED_MYSQL_IMAGE: &str = "mysql:8.4";
pub const SHARED_POSTGRES_IMAGE: &str = "postgres:16-alpine";
pub const SHARED_PHP_MY_ADMIN_IMAGE: &str = "phpmyadmin:5-apache";

pub const PHP_MY_ADMIN_PORT: i32 = 80;
pub const PHP_MY_ADMIN_ALIAS: &str = "pma";
const PHP_MY_ADMIN_SSO_PATH_PATTERN: &str = "/_sso*";
const PHP_MY_ADMIN_SSO_REWRITE_PATH: &str = "/api/phpmyadmin/sso";
const PHP_MY_ADMIN_MAX_UPLOAD_MB: i32 = 64;

const DATABASE_READY_TIMEOUT: Duration = Duration::from_secs(2 * 60);

/// One long-lived engine server.
#[derive(Debug, Clone)]
pub(crate) struct SharedServer {
    pub(crate) name: String,
    pub(crate) image: String,
    pub(crate) port: i32,
    pub(crate) volume: String,
    pub(crate) mount_path: String,
    pub(crate) memory_mb: i64,
    pub(crate) cpu: f64,
    pub(crate) env: HashMap<String, String>,
    pub(crate) command: Vec<String>,
    pub(crate) ready_probe: Vec<String>,
    pub(crate) capabilities: Vec<String>,
}

pub(crate) fn shared_server_for(engine: &str) -> SharedServer {
    if engine == DATABASE_ENGINE_MYSQL {
        return SharedServer {
            name: SHARED_MYSQL_CONTAINER_NAME.to_owned(),
            image: SHARED_MYSQL_IMAGE.to_owned(),
            port: MYSQL_PORT,
            volume: SHARED_MYSQL_VOLUME.to_owned(),
            mount_path: MYSQL_DATA_MOUNT_PATH.to_owned(),
            memory_mb: SHARED_SERVER_MEMORY_MB,
            cpu: SHARED_SERVER_CPU,
            env: HashMap::new(),
            command: vec![
                "--innodb-buffer-pool-size=96M".to_owned(),
                "--performance-schema=OFF".to_owned(),
                "--max-connections=100".to_owned(),
            ],
            ready_probe: vec![
                "mysqladmin".to_owned(),
                "--protocol=tcp".to_owned(),
                "--host=127.0.0.1".to_owned(),
                "--silent".to_owned(),
                "ping".to_owned(),
            ],
            capabilities: vec![
                "CHOWN".to_owned(),
                "DAC_OVERRIDE".to_owned(),
                "FOWNER".to_owned(),
                "SETGID".to_owned(),
                "SETUID".to_owned(),
            ],
        };
    }

    SharedServer {
        name: SHARED_POSTGRES_CONTAINER_NAME.to_owned(),
        image: SHARED_POSTGRES_IMAGE.to_owned(),
        port: DATABASE_PORT,
        volume: SHARED_POSTGRES_VOLUME.to_owned(),
        mount_path: POSTGRES_DATA_MOUNT_PATH.to_owned(),
        memory_mb: SHARED_SERVER_MEMORY_MB,
        cpu: SHARED_SERVER_CPU,
        env: HashMap::new(),
        command: Vec::new(),
        ready_probe: vec![
            "pg_isready".to_owned(),
            "--host=127.0.0.1".to_owned(),
            "--port".to_owned(),
            DATABASE_PORT.to_string(),
        ],
        capabilities: vec![
            "CHOWN".to_owned(),
            "DAC_OVERRIDE".to_owned(),
            "FOWNER".to_owned(),
            "SETGID".to_owned(),
            "SETUID".to_owned(),
        ],
    }
}

pub(crate) fn normalise_engine(engine: &str) -> RuntimeResult<String> {
    match engine {
        "" | DATABASE_ENGINE_POSTGRES => Ok(DATABASE_ENGINE_POSTGRES.to_owned()),
        DATABASE_ENGINE_MYSQL => Ok(DATABASE_ENGINE_MYSQL.to_owned()),
        other => Err(RuntimeError::InvalidDatabase(format!(
            "invalid database request: unknown engine {other:?}"
        ))),
    }
}

/// One Database found inside a shared server.
#[derive(Debug, Clone)]
pub(crate) struct Tenant {
    pub(crate) schema: String,
    pub(crate) role: String,
}

impl Manager {
    /// Provisions the Database's schema and role inside its shared server. It is
    /// idempotent: a retried create never replaces the schema and only re-applies
    /// the requested password.
    pub(crate) async fn ensure_database_state(
        &self,
        request: DatabaseRequest,
    ) -> RuntimeResult<DatabaseState> {
        validate_database_request(&request)?;

        let engine = normalise_engine(&request.engine)?;
        let server = shared_server_for(&engine);
        self.ensure_shared_server(&server).await?;

        let _unlock = self
            .lock_service(&database_lock_key(&request.database_id))
            .await;

        let network = super::manager::project_network(&request.project_id);
        self.docker
            .ensure_network(&network)
            .await
            .map_err(|error| {
                RuntimeError::Other(format!("could not prepare the Project network: {error}"))
            })?;

        let info = self
            .docker
            .inspect_container(&server.name)
            .await
            .map_err(|_| {
                RuntimeError::InvalidDatabase(format!(
                    "invalid database request: the shared {engine} server is not running"
                ))
            })?;
        if !info.running() {
            return Err(RuntimeError::InvalidDatabase(format!(
                "invalid database request: the shared {engine} server is not running"
            )));
        }
        if !info.on_network(&network) {
            self.docker
                .connect_network(&network, &info.id, DATABASE_ALIAS)
                .await
                .map_err(|error| {
                    RuntimeError::Other(format!(
                        "could not attach the shared server to the Project network: {error}"
                    ))
                })?;
        }

        self.provision_schema(&engine, &request).await?;

        if engine == DATABASE_ENGINE_MYSQL {
            self.ensure_php_my_admin(&request.php_my_admin_hostname)
                .await?;
        }

        self.database_state(&request.database_id, &engine, request.storage_limit_mb)
            .await
    }

    /// Creates the shared server and its Volume, or starts an existing one. It
    /// never replaces the Volume, so tenant data survives.
    async fn ensure_shared_server(&self, server: &SharedServer) -> RuntimeResult<()> {
        self.docker
            .ensure_network("stealth_default")
            .await
            .map_err(|error| {
                RuntimeError::Other(format!("could not prepare the platform network: {error}"))
            })?;

        self.docker
            .ensure_volume(VolumeSpec {
                name: server.volume.clone(),
                size_mb: MAX_DATABASE_STORAGE_MB * 20,
                labels: HashMap::from([(LABEL_TYPE.to_owned(), RESOURCE_TYPE_DATABASE.to_owned())]),
            })
            .await
            .map_err(|error| {
                RuntimeError::Other(format!(
                    "could not prepare the shared {} data Volume: {error}",
                    server.name
                ))
            })?;

        if let Ok(info) = self.docker.inspect_container(&server.name).await {
            if info.running() {
                return Ok(());
            }
            self.docker
                .start_container(&info.id)
                .await
                .map_err(|error| {
                    RuntimeError::Other(format!(
                        "could not start the shared {} server: {error}",
                        server.name
                    ))
                })?;

            return self.wait_shared_server_ready(server).await;
        }

        let mut environment = server.env.clone();
        if server.port == MYSQL_PORT {
            environment.insert(
                "MYSQL_ROOT_PASSWORD".to_owned(),
                self.mysql_root_password.clone(),
            );
        } else {
            environment.insert("POSTGRES_USER".to_owned(), SHARED_POSTGRES_ADMIN.to_owned());
            environment.insert(
                "POSTGRES_PASSWORD".to_owned(),
                self.postgres_admin_password.clone(),
            );
            environment.insert("POSTGRES_DB".to_owned(), "postgres".to_owned());
        }

        self.docker
            .create_container(ContainerSpec {
                name: server.name.clone(),
                network: "stealth_default".to_owned(),
                network_alias: server.name.clone(),
                image: server.image.clone(),
                port: server.port,
                cpu: server.cpu,
                memory_mb: server.memory_mb,
                command: server.command.clone(),
                environment,
                volume: Some(VolumeMount {
                    name: server.volume.clone(),
                    mount_path: server.mount_path.clone(),
                    size_mb: MAX_DATABASE_STORAGE_MB * 20,
                }),
                read_only_root: false,
                capabilities: server.capabilities.clone(),
                labels: HashMap::from([(LABEL_TYPE.to_owned(), RESOURCE_TYPE_DATABASE.to_owned())]),
                ..ContainerSpec::default()
            })
            .await
            .map_err(|error| {
                RuntimeError::Other(format!(
                    "could not start the shared {} server: {error}",
                    server.name
                ))
            })?;

        self.wait_shared_server_ready(server).await
    }

    async fn wait_shared_server_ready(&self, server: &SharedServer) -> RuntimeResult<()> {
        let deadline = Instant::now() + DATABASE_READY_TIMEOUT;
        let mut last_error: Option<String>;

        loop {
            let info = self
                .docker
                .inspect_container(&server.name)
                .await
                .map_err(|_| {
                    RuntimeError::InvalidDatabase(format!(
                        "invalid database request: the shared {} server disappeared",
                        server.name
                    ))
                })?;
            if !info.running() {
                return Err(RuntimeError::InvalidDatabase(format!(
                    "invalid database request: the shared {} server exited before it became ready",
                    server.name
                )));
            }

            match self.docker.exec(&info.id, &server.ready_probe, "").await {
                Ok(_) => return Ok(()),
                Err(error) => last_error = Some(error.to_string()),
            }

            if Instant::now() >= deadline {
                return Err(RuntimeError::Other(format!(
                    "the shared {} server did not become ready within {:?}: {}",
                    server.name,
                    DATABASE_READY_TIMEOUT,
                    last_error.as_deref().unwrap_or_default().trim()
                )));
            }

            tokio::time::sleep(self.poll_interval).await;
        }
    }

    /// Creates the Database and role and grants the role privileges on its own
    /// schema only. Passwords travel on standard input, never in arguments.
    async fn provision_schema(&self, engine: &str, request: &DatabaseRequest) -> RuntimeResult<()> {
        let server = shared_server_for(engine);
        let info = self
            .docker
            .inspect_container(&server.name)
            .await
            .map_err(|_| {
                RuntimeError::InvalidDatabase(format!(
                    "invalid database request: the shared {engine} server is not running"
                ))
            })?;
        if !info.running() {
            return Err(RuntimeError::InvalidDatabase(format!(
                "invalid database request: the shared {engine} server is not running"
            )));
        }

        let schema = &request.database_name;
        let role = &request.username;

        if engine == DATABASE_ENGINE_MYSQL {
            let statement = format!(
                "CREATE DATABASE IF NOT EXISTS {schema_q};\n\
                 CREATE USER IF NOT EXISTS {role_l}@'%' IDENTIFIED BY {password};\n\
                 ALTER USER {role_l}@'%' IDENTIFIED BY {password};\n\
                 GRANT ALL PRIVILEGES ON {schema_q}.* TO {role_l}@'%';\n\
                 FLUSH PRIVILEGES;\n",
                schema_q = quote_mysql_identifier(schema),
                role_l = quote_mysql_literal(role),
                password = quote_mysql_literal(&request.password),
            );
            self.docker
                .exec(&info.id, &mysql_root_command(), &statement)
                .await
                .map_err(|error| {
                    RuntimeError::Other(redact_secret(&error.to_string(), &request.password))
                })?;

            return Ok(());
        }

        // The role is created or reseated, then the database is created owned by
        // it. CREATE DATABASE cannot run inside a DO block, so it is a guarded
        // statement: `\gexec` only runs it when the database is missing.
        let role_statement = format!(
            "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = {role_s}) \
             THEN CREATE ROLE {role_q} LOGIN PASSWORD {password}; \
             ELSE ALTER ROLE {role_q} WITH LOGIN PASSWORD {password}; END IF; END $$;\n",
            role_s = quote_sql_string(role),
            role_q = quote_sql_identifier(role),
            password = quote_sql_string(&request.password),
        );
        self.docker
            .exec(&info.id, &postgres_admin_command(), &role_statement)
            .await
            .map_err(|error| {
                RuntimeError::Other(redact_secret(&error.to_string(), &request.password))
            })?;

        let database_statement = format!(
            "SELECT 'CREATE DATABASE {schema_q} OWNER {role_q}' WHERE NOT EXISTS \
             (SELECT FROM pg_database WHERE datname = {schema_s})\\gexec\n",
            schema_q = quote_sql_identifier(schema),
            role_q = quote_sql_identifier(role),
            schema_s = quote_sql_string(schema),
        );
        self.docker
            .exec(&info.id, &postgres_admin_command(), &database_statement)
            .await
            .map_err(|error| {
                RuntimeError::Other(redact_secret(&error.to_string(), &request.password))
            })?;

        Ok(())
    }

    /// Starts or adopts the one phpMyAdmin for the node and programs its route.
    async fn ensure_php_my_admin(&self, hostname: &str) -> RuntimeResult<()> {
        let hostname = hostname.trim();
        if hostname.is_empty() {
            return Ok(());
        }

        self.docker
            .ensure_network("stealth_default")
            .await
            .map_err(|error| {
                RuntimeError::Other(format!("could not prepare the platform network: {error}"))
            })?;

        let labels = HashMap::from([
            (
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE_PHP_MY_ADMIN.to_owned(),
            ),
            (LABEL_HOSTNAME.to_owned(), hostname.to_owned()),
            (LABEL_PORT.to_owned(), PHP_MY_ADMIN_PORT.to_string()),
            (LABEL_ALIAS.to_owned(), PHP_MY_ADMIN_ALIAS.to_owned()),
        ]);
        let environment = HashMap::from([
            (
                "PMA_HOST".to_owned(),
                SHARED_MYSQL_CONTAINER_NAME.to_owned(),
            ),
            ("PMA_PORT".to_owned(), MYSQL_PORT.to_string()),
            (
                "PMA_ABSOLUTE_URI".to_owned(),
                format!("https://{hostname}/"),
            ),
            (
                "UPLOAD_LIMIT".to_owned(),
                format!("{PHP_MY_ADMIN_MAX_UPLOAD_MB}M"),
            ),
        ]);

        if let Ok(info) = self
            .docker
            .inspect_container(SHARED_PHP_MY_ADMIN_CONTAINER_NAME)
            .await
        {
            // A hostname change makes the absolute URI stale, so the container
            // is replaced rather than reused. It holds no state of its own.
            if info.labels.get(LABEL_HOSTNAME).map(String::as_str) != Some(hostname) {
                let _ = self.docker.remove_container(&info.id, true).await;
            } else {
                if !info.running() {
                    self.docker
                        .start_container(&info.id)
                        .await
                        .map_err(|error| {
                            RuntimeError::Other(format!("could not start phpMyAdmin: {error}"))
                        })?;
                }

                return self.route_php_my_admin(hostname).await;
            }
        }

        let container_id = self
            .docker
            .create_container(ContainerSpec {
                name: SHARED_PHP_MY_ADMIN_CONTAINER_NAME.to_owned(),
                network: "stealth_default".to_owned(),
                network_alias: PHP_MY_ADMIN_ALIAS.to_owned(),
                image: SHARED_PHP_MY_ADMIN_IMAGE.to_owned(),
                port: PHP_MY_ADMIN_PORT,
                cpu: 0.25,
                memory_mb: 256,
                capabilities: vec![
                    "CHOWN".to_owned(),
                    "DAC_OVERRIDE".to_owned(),
                    "NET_BIND_SERVICE".to_owned(),
                    "SETGID".to_owned(),
                    "SETUID".to_owned(),
                ],
                environment,
                read_only_root: false,
                labels,
                ..ContainerSpec::default()
            })
            .await
            .map_err(|error| RuntimeError::Other(format!("could not start phpMyAdmin: {error}")))?;

        if let Err(error) = self.route_php_my_admin(hostname).await {
            // A browser client with no route is unreachable and would keep
            // holding memory, so it is removed with the failed attempt.
            let _ = self.docker.remove_container(&container_id, true).await;
            return Err(RuntimeError::Other(format!(
                "could not route phpMyAdmin: {error}"
            )));
        }

        Ok(())
    }

    /// Programs both routes the phpMyAdmin host needs: the browser client for
    /// every path, and a sign-in bridge that proxies to the Control Plane.
    async fn route_php_my_admin(&self, hostname: &str) -> RuntimeResult<()> {
        if !self.php_my_admin_upstream.is_empty() {
            self.router
                .put_route(Route {
                    hostname: hostname.to_owned(),
                    path: PHP_MY_ADMIN_SSO_PATH_PATTERN.to_owned(),
                    upstream: self.php_my_admin_upstream.clone(),
                    rewrite_to: PHP_MY_ADMIN_SSO_REWRITE_PATH.to_owned(),
                    ..Route::default()
                })
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;
        }

        self.router
            .put_route(Route {
                hostname: hostname.to_owned(),
                upstream: super::upstream(PHP_MY_ADMIN_ALIAS, PHP_MY_ADMIN_PORT),
                ..Route::default()
            })
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))
    }

    /// Reports a Database's health and storage usage.
    pub(crate) async fn get_database_state(
        &self,
        database_id: &str,
        storage_limit_mb: i32,
    ) -> RuntimeResult<DatabaseState> {
        if database_id.trim().is_empty() {
            return Err(RuntimeError::InvalidDatabase(
                "invalid database request: databaseId is required".to_owned(),
            ));
        }

        let engine = self.engine_for_database(database_id).await;

        self.database_state(database_id, &engine, storage_limit_mb)
            .await
    }

    /// Drops the Database's schema and role. A Database that is already gone
    /// counts as removed.
    pub(crate) async fn remove_database_state(&self, database_id: &str) -> RuntimeResult<bool> {
        if database_id.trim().is_empty() {
            return Err(RuntimeError::InvalidDatabase(
                "invalid database request: databaseId is required".to_owned(),
            ));
        }

        // A proxy left over from the previous per-Project model must still be
        // revoked, or its listener would outlive the Database.
        self.remove_database_proxy_state(database_id).await?;

        let _unlock = self.lock_service(&database_lock_key(database_id)).await;

        // The schema and role names are derived from the id, exactly as the
        // Control Plane derives them, so removal never needs the row.
        self.remove_database_objects(DATABASE_ENGINE_MYSQL, database_id)
            .await?;
        self.remove_database_objects(DATABASE_ENGINE_POSTGRES, database_id)
            .await?;

        Ok(true)
    }

    async fn remove_database_objects(&self, engine: &str, database_id: &str) -> RuntimeResult<()> {
        let server = shared_server_for(engine);
        let info = match self.docker.inspect_container(&server.name).await {
            Ok(info) if info.running() => info,
            _ => return Ok(()),
        };

        let schema = schema_name_for(database_id);
        // Removal must drop the role that actually owns the schema.
        let role = database_role(self, engine, database_id).await;

        if engine == DATABASE_ENGINE_MYSQL {
            let statement = format!(
                "DROP DATABASE IF EXISTS {};\nDROP USER IF EXISTS {}@'%';\nFLUSH PRIVILEGES;\n",
                quote_mysql_identifier(&schema),
                quote_mysql_literal(&role),
            );
            self.docker
                .exec(&info.id, &mysql_root_command(), &statement)
                .await
                .map_err(|error| {
                    RuntimeError::Other(format!("could not drop the MySQL Database: {error}"))
                })?;

            return Ok(());
        }

        // PostgreSQL refuses to drop a role that still owns objects, so the
        // database goes first, then the role.
        let statement = format!(
            "SELECT 'DROP DATABASE IF EXISTS {schema_q}' WHERE EXISTS \
             (SELECT FROM pg_database WHERE datname = {schema_s})\\gexec\n\
             DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = {role_s}) \
             THEN DROP ROLE {role_q}; END IF; END $$;\n",
            schema_q = quote_sql_identifier(&schema),
            schema_s = quote_sql_string(&schema),
            role_s = quote_sql_string(&role),
            role_q = quote_sql_identifier(&role),
        );
        self.docker
            .exec(&info.id, &postgres_admin_command(), &statement)
            .await
            .map_err(|error| {
                RuntimeError::Other(format!("could not drop the PostgreSQL Database: {error}"))
            })?;

        Ok(())
    }

    /// Changes the role's password inside the shared server.
    pub(crate) async fn rotate_database_password_state(
        &self,
        request: DatabasePasswordRequest,
    ) -> RuntimeResult<DatabaseState> {
        validate_database_password_request(&request)?;

        let engine = normalise_engine(&request.engine)?;
        let server = shared_server_for(&engine);

        let _unlock = self
            .lock_service(&database_lock_key(&request.database_id))
            .await;

        let info = self
            .docker
            .inspect_container(&server.name)
            .await
            .map_err(|_| RuntimeError::UnknownDatabase)?;
        if !info.running() {
            return Err(RuntimeError::UnknownDatabase);
        }

        let role = database_role(self, &engine, &request.database_id).await;

        if engine == DATABASE_ENGINE_MYSQL {
            let statement = format!(
                "ALTER USER {}@'%' IDENTIFIED BY {};\n",
                quote_mysql_literal(&role),
                quote_mysql_literal(&request.password),
            );
            self.docker
                .exec(&info.id, &mysql_root_command(), &statement)
                .await
                .map_err(|error| {
                    RuntimeError::Other(redact_secret(&error.to_string(), &request.password))
                })?;
        } else {
            let statement = format!(
                "ALTER ROLE {} WITH PASSWORD {};\n",
                quote_sql_identifier(&role),
                quote_sql_string(&request.password),
            );
            self.docker
                .exec(&info.id, &postgres_admin_command(), &statement)
                .await
                .map_err(|error| {
                    RuntimeError::Other(redact_secret(&error.to_string(), &request.password))
                })?;
        }

        self.database_state(&request.database_id, &engine, MAX_DATABASE_STORAGE_MB)
            .await
    }

    /// Locks a Database role whose schema has grown past the storage limit, and
    /// unlocks it again once it fits.
    pub async fn enforce_databases(&self) -> RuntimeResult<i64> {
        let mut locked = 0;

        for engine in [DATABASE_ENGINE_MYSQL, DATABASE_ENGINE_POSTGRES] {
            let server = shared_server_for(engine);
            let info = match self.docker.inspect_container(&server.name).await {
                Ok(info) if info.running() => info,
                _ => continue,
            };
            let _ = info;

            for tenant in self.tenants(engine).await {
                let usage = self.tenant_usage(engine, &tenant.schema).await;
                let over = usage > MAX_DATABASE_STORAGE_MB as i64;
                if let Err(error) = self.set_role_locked(engine, &tenant.role, over).await {
                    tracing::warn!(
                        schema = %tenant.schema,
                        "database: could not set the role lock: {error}"
                    );
                    continue;
                }
                if over {
                    tracing::warn!(
                        schema = %tenant.schema,
                        usage,
                        limit = MAX_DATABASE_STORAGE_MB,
                        "database is over its limit; the role is locked"
                    );
                    locked += 1;
                }
            }
        }

        Ok(locked)
    }

    /// Lists the Database schemas inside a shared server.
    pub(crate) async fn tenants(&self, engine: &str) -> Vec<Tenant> {
        let server = shared_server_for(engine);
        let info = match self.docker.inspect_container(&server.name).await {
            Ok(info) if info.running() => info,
            _ => return Vec::new(),
        };

        let prefix = schema_prefix();
        if engine == DATABASE_ENGINE_MYSQL {
            let statement = format!(
                "SELECT s.SCHEMA_NAME, COALESCE(MIN(d.User), '') FROM information_schema.SCHEMATA s \
                 LEFT JOIN mysql.db d ON d.Db = s.SCHEMA_NAME \
                 WHERE s.SCHEMA_NAME LIKE {} GROUP BY s.SCHEMA_NAME;",
                quote_mysql_literal(&format!("{prefix}%")),
            );
            let output = match self
                .docker
                .exec(&info.id, &mysql_root_query_command(), &statement)
                .await
            {
                Ok(output) => output,
                Err(error) => {
                    tracing::warn!("list MySQL Databases: {error}");
                    return Vec::new();
                }
            };

            return tenants_from_output(&output);
        }

        let statement = format!(
            "SELECT datname, pg_get_userbyid(datdba) FROM pg_database WHERE datname LIKE {};",
            quote_sql_string(&format!("{prefix}%")),
        );
        let output = match self
            .docker
            .exec(&info.id, &postgres_admin_query_command(), &statement)
            .await
        {
            Ok(output) => output,
            Err(error) => {
                tracing::warn!("list PostgreSQL Databases: {error}");
                return Vec::new();
            }
        };

        tenants_from_output(&output)
    }

    /// Locks or unlocks a role so an over-quota tenant cannot keep writing.
    async fn set_role_locked(&self, engine: &str, role: &str, locked: bool) -> RuntimeResult<()> {
        let server = shared_server_for(engine);
        let info = match self.docker.inspect_container(&server.name).await {
            Ok(info) if info.running() => info,
            _ => return Ok(()),
        };

        if engine == DATABASE_ENGINE_MYSQL {
            let action = if locked {
                "ACCOUNT LOCK"
            } else {
                "ACCOUNT UNLOCK"
            };
            let statement = format!("ALTER USER {}@'%' {action};\n", quote_mysql_literal(role));
            self.docker
                .exec(&info.id, &mysql_root_command(), &statement)
                .await
                .map_err(|error| RuntimeError::Other(error.to_string()))?;

            return Ok(());
        }

        let action = if locked { "NOLOGIN" } else { "LOGIN" };
        let statement = format!("ALTER ROLE {} WITH {action};\n", quote_sql_identifier(role));
        self.docker
            .exec(&info.id, &postgres_admin_command(), &statement)
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        Ok(())
    }

    /// Reads the shared server and derives the health the dashboard shows.
    async fn database_state(
        &self,
        database_id: &str,
        engine: &str,
        storage_limit_mb: i32,
    ) -> RuntimeResult<DatabaseState> {
        let storage_limit_mb =
            if storage_limit_mb <= 0 || storage_limit_mb > MAX_DATABASE_STORAGE_MB {
                MAX_DATABASE_STORAGE_MB
            } else {
                storage_limit_mb
            };

        let server = shared_server_for(engine);
        let info = match self.docker.inspect_container(&server.name).await {
            Ok(info) => info,
            Err(_) => {
                return Ok(DatabaseState {
                    database_id: database_id.to_owned(),
                    engine: engine.to_owned(),
                    status: "absent".to_owned(),
                    storage_limit_mb,
                    ..DatabaseState::default()
                });
            }
        };

        let usage = self
            .tenant_usage(engine, &schema_name_for(database_id))
            .await;

        let mut status = "stopped";
        let mut healthy = false;
        if info.running() {
            status = "running";
            healthy = self.server_healthy(&info, engine).await;
        } else if info.state == "dead" {
            status = "failed";
        }

        let mut php_my_admin_ready = false;
        if engine == DATABASE_ENGINE_MYSQL {
            if let Ok(sidecar) = self
                .docker
                .inspect_container(SHARED_PHP_MY_ADMIN_CONTAINER_NAME)
                .await
            {
                php_my_admin_ready = sidecar.running();
            }
        }

        Ok(DatabaseState {
            database_id: database_id.to_owned(),
            engine: engine.to_owned(),
            status: status.to_owned(),
            container_id: info.id,
            hostname: DATABASE_ALIAS.to_owned(),
            storage_limit_mb,
            usage_mb: usage,
            healthy,
            php_my_admin_ready,
            over_quota: usage > storage_limit_mb as i64,
        })
    }

    /// Reports which shared server holds the Database's schema.
    pub(crate) async fn engine_for_database(&self, database_id: &str) -> String {
        let schema = schema_name_for(database_id);

        if let Ok(info) = self
            .docker
            .inspect_container(SHARED_MYSQL_CONTAINER_NAME)
            .await
        {
            if info.running() {
                let statement = format!(
                    "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = {};",
                    quote_mysql_literal(&schema),
                );
                if let Ok(output) = self
                    .docker
                    .exec(&info.id, &mysql_root_query_command(), &statement)
                    .await
                {
                    if output.trim() == "1" {
                        return DATABASE_ENGINE_MYSQL.to_owned();
                    }
                }
            }
        }

        DATABASE_ENGINE_POSTGRES.to_owned()
    }

    /// Reports how much space a schema uses, in megabytes.
    pub(crate) async fn tenant_usage(&self, engine: &str, schema: &str) -> i64 {
        let server = shared_server_for(engine);
        let info = match self.docker.inspect_container(&server.name).await {
            Ok(info) if info.running() => info,
            _ => return 0,
        };

        if engine == DATABASE_ENGINE_MYSQL {
            let statement = format!(
                "SELECT COALESCE(ROUND(SUM(data_length + index_length) / 1024 / 1024), 0) \
                 FROM information_schema.tables WHERE table_schema = {};",
                quote_mysql_literal(schema),
            );
            return match self
                .docker
                .exec(&info.id, &mysql_root_query_command(), &statement)
                .await
            {
                Ok(output) => output.trim().parse::<i64>().unwrap_or(0),
                Err(_) => 0,
            };
        }

        let statement = format!(
            "SELECT COALESCE(ROUND(pg_database_size({}) / 1024 / 1024), 0);",
            quote_sql_string(schema),
        );
        match self
            .docker
            .exec(&info.id, &postgres_admin_query_command(), &statement)
            .await
        {
            Ok(output) => output.trim().parse::<i64>().unwrap_or(0),
            Err(_) => 0,
        }
    }

    async fn server_healthy(&self, info: &ContainerInfo, engine: &str) -> bool {
        let server = shared_server_for(engine);

        self.docker
            .exec(&info.id, &server.ready_probe, "")
            .await
            .is_ok()
    }

    /// Restores the browser client's route after a restart.
    pub(crate) async fn reconcile_databases(&self) {
        self.reconcile_php_my_admin().await;
    }

    async fn reconcile_php_my_admin(&self) {
        let container = match self
            .docker
            .inspect_container(SHARED_PHP_MY_ADMIN_CONTAINER_NAME)
            .await
        {
            Ok(container) if container.running() => container,
            _ => return,
        };
        let hostname = container
            .labels
            .get(LABEL_HOSTNAME)
            .cloned()
            .unwrap_or_default();
        if hostname.is_empty() {
            return;
        }

        if let Err(error) = self.route_php_my_admin(&hostname).await {
            tracing::warn!("reconcile phpMyAdmin: could not restore the route: {error}");
        }
    }

    /// Removes a phpMyAdmin that is not the shared one.
    pub(crate) async fn prune_orphan_php_my_admin(&self) -> RuntimeResult<i64> {
        let containers = self
            .docker
            .list_containers(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE_PHP_MY_ADMIN.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let mut removed = 0;
        for container in containers {
            if container.name == SHARED_PHP_MY_ADMIN_CONTAINER_NAME {
                continue;
            }
            if let Some(hostname) = container.labels.get(LABEL_HOSTNAME) {
                if !hostname.is_empty() {
                    // The route must go first, or Caddy would keep dialing a
                    // client that no longer exists and answer 502.
                    if let Err(error) = self.router.delete_route(hostname).await {
                        tracing::warn!(
                            hostname = %hostname,
                            "cleanup: could not remove orphan phpMyAdmin route: {error}"
                        );
                    }
                }
            }
            match self.docker.remove_container(&container.id, true).await {
                Ok(()) => removed += 1,
                Err(error) => tracing::warn!(
                    container = %container.name,
                    "cleanup: could not remove orphan phpMyAdmin: {error}"
                ),
            }
        }

        Ok(removed)
    }

    /// Removes a per-Database Volume left over from the per-Project model.
    pub(crate) async fn prune_orphan_database_volumes(&self) -> RuntimeResult<i64> {
        let volumes = self
            .docker
            .list_volumes(Some(&HashMap::from([(
                LABEL_TYPE.to_owned(),
                RESOURCE_TYPE_DATABASE.to_owned(),
            )])))
            .await
            .map_err(|error| RuntimeError::Other(error.to_string()))?;

        let mut removed = 0;
        for volume in volumes {
            if volume
                .labels
                .get(LABEL_DATABASE_ID)
                .is_none_or(String::is_empty)
            {
                continue;
            }
            match self.docker.remove_volume(&volume.name).await {
                Ok(_) => removed += 1,
                Err(error) => tracing::warn!(
                    volume = %volume.name,
                    "cleanup: could not remove orphan Database Volume: {error}"
                ),
            }
        }

        Ok(removed)
    }

    /// Returns the role that owns a schema inside the shared server.
    async fn role_for_schema(&self, engine: &str, schema: &str) -> Option<String> {
        let server = shared_server_for(engine);
        let info = match self.docker.inspect_container(&server.name).await {
            Ok(info) if info.running() => info,
            _ => return None,
        };

        if engine == DATABASE_ENGINE_MYSQL {
            let statement = format!(
                "SELECT COALESCE(MIN(User), '') FROM mysql.db WHERE Db = {};",
                quote_mysql_literal(schema),
            );
            let output = self
                .docker
                .exec(&info.id, &mysql_root_query_command(), &statement)
                .await
                .ok()?;
            let role = output.trim().to_owned();
            if !valid_database_role(&role) {
                return None;
            }

            return Some(role);
        }

        let statement = format!(
            "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = {};",
            quote_sql_string(schema),
        );
        let output = self
            .docker
            .exec(&info.id, &postgres_admin_query_command(), &statement)
            .await
            .ok()?;
        let role = output.trim().to_owned();
        // The shared server's own superuser owns nothing a tenant should reuse.
        if !valid_database_role(&role) || role == SHARED_POSTGRES_ADMIN {
            return None;
        }

        Some(role)
    }
}

/// Resolves a Database's role, preferring the server and falling back to the
/// legacy derived name.
pub(crate) async fn database_role(manager: &Manager, engine: &str, database_id: &str) -> String {
    if let Some(role) = manager
        .role_for_schema(engine, &schema_name_for(database_id))
        .await
    {
        return role;
    }

    database_object_names(database_id).1
}

fn database_lock_key(database_id: &str) -> String {
    format!("database:{database_id}")
}

fn schema_prefix() -> &'static str {
    "db_"
}

/// Derives the schema and role for a Database id. MySQL caps a user name at 32
/// characters, so both names use a 24 character key from the id.
pub(crate) fn database_object_names(database_id: &str) -> (String, String) {
    let mut key: String = sanitize_id(database_id).replace('-', "");
    if key.len() > 24 {
        key.truncate(24);
    }
    if key.is_empty() {
        key = "tenant".to_owned();
    }

    (format!("{}{key}", schema_prefix()), format!("u_{key}"))
}

pub(crate) fn schema_name_for(database_id: &str) -> String {
    database_object_names(database_id).0
}

fn mysql_root_command() -> Vec<String> {
    vec![
        "sh".to_owned(),
        "-c".to_owned(),
        r#"MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --user=root"#.to_owned(),
    ]
}

fn mysql_root_query_command() -> Vec<String> {
    vec![
        "sh".to_owned(),
        "-c".to_owned(),
        r#"MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --user=root --skip-column-names --batch"#
            .to_owned(),
    ]
}

fn postgres_admin_command() -> Vec<String> {
    vec![
        "psql".to_owned(),
        "--username".to_owned(),
        SHARED_POSTGRES_ADMIN.to_owned(),
        "--dbname".to_owned(),
        "postgres".to_owned(),
        "--no-psqlrc".to_owned(),
        "--set".to_owned(),
        "ON_ERROR_STOP=1".to_owned(),
    ]
}

fn postgres_admin_query_command() -> Vec<String> {
    vec![
        "psql".to_owned(),
        "--username".to_owned(),
        SHARED_POSTGRES_ADMIN.to_owned(),
        "--dbname".to_owned(),
        "postgres".to_owned(),
        "--no-psqlrc".to_owned(),
        "--tuples-only".to_owned(),
        "--no-align".to_owned(),
    ]
}

/// Parses one `<schema>\t<role>` pair per line.
fn tenants_from_output(output: &str) -> Vec<Tenant> {
    let mut found = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for line in output.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }

        let (schema, role) = match line.split_once('\t') {
            Some((schema, role)) => (schema.trim(), role.trim()),
            None => (line, ""),
        };
        if schema.is_empty() || seen.contains(schema) || !schema.starts_with(schema_prefix()) {
            continue;
        }
        // MySQL reports the grantee as `'user'@'%'`; only the user matters.
        let role = match role.find('@') {
            Some(at) if at > 0 => role[..at].trim_matches(|char| matches!(char, '\'' | '`' | '"')),
            _ => role,
        };
        if !valid_database_role(role) {
            continue;
        }
        seen.insert(schema.to_owned());

        found.push(Tenant {
            schema: schema.to_owned(),
            role: role.to_owned(),
        });
    }

    found
}

fn validate_database_request(request: &DatabaseRequest) -> RuntimeResult<()> {
    normalise_engine(&request.engine)?;

    if request.database_id.trim().is_empty() {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: databaseId is required".to_owned(),
        ));
    }
    if request.project_id.trim().is_empty() {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: projectId is required".to_owned(),
        ));
    }
    if request.organization_id.trim().is_empty() {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: organizationId is required".to_owned(),
        ));
    }
    if !valid_password(&request.password) {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: password must be between 1 and 256 bytes and contain no NUL"
                .to_owned(),
        ));
    }
    if request.storage_limit_mb <= 0 || request.storage_limit_mb > MAX_DATABASE_STORAGE_MB {
        return Err(RuntimeError::InvalidDatabase(format!(
            "invalid database request: storageLimitMb must be between 1 and {MAX_DATABASE_STORAGE_MB}"
        )));
    }

    // The schema still has to match its derived form: the id decides where the
    // data lives. The role is chosen by the Control Plane and validated as an
    // identifier instead of compared to a formula.
    if !request.database_name.is_empty()
        && request.database_name != schema_name_for(&request.database_id)
    {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: databaseName does not match the derived schema".to_owned(),
        ));
    }
    if !valid_database_role(&request.username) {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: username must be 1-32 letters, digits or underscores"
                .to_owned(),
        ));
    }

    validate_php_my_admin(request)
}

fn validate_php_my_admin(request: &DatabaseRequest) -> RuntimeResult<()> {
    let hostname = request.php_my_admin_hostname.trim();
    let engine = normalise_engine(&request.engine)?;

    if engine == DATABASE_ENGINE_MYSQL {
        if hostname.is_empty() {
            return Err(RuntimeError::InvalidDatabase(
                "invalid database request: phpMyAdminHostname is required for MySQL".to_owned(),
            ));
        }
        if super::hostnames::normalize_hostname(hostname).is_err() {
            return Err(RuntimeError::InvalidDatabase(
                "invalid database request: phpMyAdminHostname is not a valid hostname".to_owned(),
            ));
        }

        return Ok(());
    }

    if !hostname.is_empty() {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: phpMyAdminHostname is only valid for MySQL".to_owned(),
        ));
    }

    Ok(())
}

fn validate_database_password_request(request: &DatabasePasswordRequest) -> RuntimeResult<()> {
    normalise_engine(&request.engine)?;

    if request.database_id.trim().is_empty() {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: databaseId is required".to_owned(),
        ));
    }
    if !valid_password(&request.password) {
        return Err(RuntimeError::InvalidDatabase(
            "invalid database request: password must be between 1 and 256 bytes and contain no NUL"
                .to_owned(),
        ));
    }

    Ok(())
}

fn valid_password(value: &str) -> bool {
    !value.is_empty() && value.len() <= 256 && !value.contains('\0')
}

/// Accepts a role the shared server can hold. Both engines allow letters, digits
/// and underscores; MySQL caps the name at 32 characters.
fn valid_database_role(value: &str) -> bool {
    if value.is_empty() || value.len() > 32 {
        return false;
    }
    if matches!(
        value.to_lowercase().as_str(),
        "root" | "mysql" | "postgres" | SHARED_POSTGRES_ADMIN | "admin" | "public"
    ) {
        return false;
    }

    value
        .chars()
        .all(|char| char.is_ascii_alphanumeric() || char == '_')
}

/// Quotes a MySQL string literal. MySQL treats a backslash as an escape
/// character, so it is doubled as well as the quote.
fn quote_mysql_literal(value: &str) -> String {
    format!("'{}'", value.replace('\\', "\\\\").replace('\'', "''"))
}

fn quote_mysql_identifier(value: &str) -> String {
    format!("`{}`", value.replace('`', "``"))
}

fn quote_sql_identifier(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

fn quote_sql_string(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn redact_secret(message: &str, secret: &str) -> String {
    if secret.is_empty() {
        message.to_owned()
    } else {
        message.replace(secret, "***")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derives_names() {
        let (schema, role) = database_object_names("0f8fad5b-d9cb-469f-a165-70867728950e");
        assert_eq!(schema, "db_0f8fad5bd9cb469fa1657086");
        assert_eq!(role, "u_0f8fad5bd9cb469fa1657086");
        assert_eq!(schema_name_for("x"), "db_x");
    }

    #[test]
    fn validates_roles() {
        assert!(valid_database_role("u_abc"));
        assert!(!valid_database_role("root"));
        assert!(!valid_database_role("bad-name"));
        assert!(!valid_database_role(""));
    }

    #[test]
    fn parses_tenants() {
        let tenants = tenants_from_output("db_a\t'u_a'@'%'\ndb_b\tu_b\ndb_c\t\nother\tu_c\n");
        assert_eq!(tenants.len(), 2);
        assert_eq!(tenants[0].role, "u_a");
        assert_eq!(tenants[1].schema, "db_b");
    }
}
