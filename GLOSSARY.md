# Stealth Hosting

A PaaS for deploying applications from a repository and providing databases, run as a public SaaS with an organization model.

## Language

### Tenancy

**User**:
A person authenticated on the platform. One User can be a Member of several Organizations.
_Avoid_: Account, customer

**Organization**:
The ownership boundary (tenant) where members work together; it owns Projects and quotas.
_Avoid_: Tenant, workspace, account

**Member**:
A User who belongs to an Organization.
_Avoid_: Participant, seat

**Role**:
The role that determines a Member's permissions inside an Organization.
_Avoid_: Permission level, rank

**Platform Admin**:
An admin-only account with cross-Organization access to handle abuse, Suspension, and platform operations; it has no Organization and does not use the user dashboard.
_Avoid_: Superadmin, root, admin user

**Admin Console**:
The cross-Organization surface for the Platform Admin — overview, infrastructure, logs, traces, errors, runs, workers, incidents, users, providers, usage, status, settings, plus Scan Findings and Abuse Reports.
_Avoid_: Admin dashboard, admin panel

### Delivery

**Project**:
A unit of work inside an Organization that groups the Services and at most one Database for one application.
_Avoid_: App, workspace

**Service**:
A unit that can be deployed separately inside a Project; it runs as one container and has at most one Volume.
_Avoid_: Website, site, app

**Deployment**:
One attempt to build and run a version of a Service.
_Avoid_: Release, roll-out

**Auto-deploy**:
A Deployment that starts by itself when the branch tip moves. For public repositories that movement is detected by polling `git ls-remote` — no webhook and no credentials — so the commit already handled is recorded in `lastAutoDeploySha` and one push does not build twice.
_Avoid_: Webhook deploy, CI trigger

**Build**:
The process of turning a repository into a container image for a Deployment.
_Avoid_: Compile, pipeline

**Volume**:
Persistent storage mounted into one Service.
_Avoid_: Disk, storage

**Bucket**:
An S3 object container for a Project, created with one Access Key and Secret Key plus a hard quota. It is not a container: it is a bucket, an IAM user, and a policy inside the shared MinIO server on the node. It can be Public (anonymous reads) or Private.
_Avoid_: Storage, folder, object

**Environment Variable**:
A configuration value injected into a Service at runtime.
_Avoid_: Env, config

**Database**:
A database the platform provides for a Project; at most one per Project. A Database is not a container: it is one schema and one role inside the shared server for its engine. The engine is chosen at provisioning time and cannot be changed in place: PostgreSQL 16, or MySQL 8.
_Avoid_: DB

**Database Engine**:
PostgreSQL 16 or MySQL 8. It decides which shared server holds the Database, the password rotation statement, and the dump tool, so it is locked on an existing Database.

**Shared Database Server**:
One container per engine for the whole node (`stealth-pgdb`, `stealth-mysql`). Every Project that has a Database is attached to its network with the alias `db`, and isolation between Databases is enforced by grants on the schema, not by containers.
_Avoid_: Database container, tenant server

**phpMyAdmin**:
A single browser client for the whole node (`stealth-pma`, alias `pma`) on the Platform Domain. Every MySQL Database is reached through the same address with its own credentials.
_Avoid_: PMA, sidecar

**Public Database Proxy**:
The TCP endpoint that used to open one Database to the outside. It has been removed for every engine: a single listener on a shared server would publish every tenant, so the request is answered with `409 database_proxy_unsupported`. Outside access only goes through a Service in the same Project.
_Avoid_: Public DB, open port

### Addressing

**Platform Subdomain**:
The default address of a Service under the platform domain; trials use nip.io.
_Avoid_: Free domain, subdomain

**Custom Domain**:
A user-owned domain pointed at a Service.
_Avoid_: Vanity domain, own domain

### Operations

**Control Plane**:
The process that serves the dashboard, API, authentication, and platform data; it does not run user containers.
_Avoid_: Panel, backend

**Node Agent**:
The process on the hosting node that runs containers, Builds, routing, logs, and Docker operations on the Control Plane's command.
_Avoid_: Runner, daemon

**Node Agent seam**:
A single module (`src/platform/node_agent.rs`) that is the only path the Control Plane takes to the Node Agent: it owns the client construction, the 404/409/502 status policy, and its failure vocabulary, so other modules call named operations, not verbs and paths. It deliberately has no injectable port — the HTTP adapter is the only adapter, and the API tests use a real fake HTTP server, so this seam is real because of locality, not because of two adapters.
_Avoid_: Agent client, agent service, transport layer

**Quota**:
A resource limit that applies to an Organization.
_Avoid_: Limit, plan

**Email provider**:
An external service (Resend or Mailjet) that sends the platform's transactional email. Its credentials are stored encrypted and managed by the Platform Admin in the Admin Console; one provider is primary and the other is the fallback when the quota runs out.
_Avoid_: SMTP server, mailserver

**Backup**:
A copy of a Volume's files or a Database at one point in time.
_Avoid_: Snapshot, dump

**Suspension**:
A Platform Admin action that stops a Service or Organization because of abuse.
_Avoid_: Ban, disable

**Abuse Report**:
A report from the public about content or Service behavior that breaks the platform rules.
_Avoid_: Complaint, ticket
