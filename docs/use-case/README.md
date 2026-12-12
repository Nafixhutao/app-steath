# UML Use Case Diagram Analysis and Documentation — Stealth Hosting

> **Historical snapshot.** This document was read from the Next.js/Go tree before the cutover to Laravel for Rust and is deliberately kept as a product record. The `lib/`, `app/`, and `database/migrations` references below point at the `archive/legacy-nextjs-tree` branch, not at `main`. The product behavior described still holds; the implementation now lives in the Control Plane crate at the repo root.

This document was compiled from a direct reading of the `app-steath` project source (the Next.js Control Plane, the worker, the Go Node Agent, and the `database/migrations` schema). Every actor, use case, and relationship below has a reference to a file that really exists in the repository. No feature was invented.

- **Reference commit**: `1f030bb4982e3c9c60383b2018f561905cc5aad9` (24 Nov 2026)
- **Diagram files**: `docs/use-case/diagrams/*.puml` (PlantUML source) + `*.svg` (rendered output, used in Part D) + `*.png` (raster versions for direct viewing)
- **How to re-render**:
  - SVG: `POST https://kroki.io/plantuml/svg` with the `.puml` file contents
  - PNG: `POST https://kroki.io/plantuml/png` with the `.puml` file contents

---

## A. System Description

### A.1 Purpose

Stealth Hosting is a Railway-style **Platform as a Service (PaaS)**: the user connects a Git repository, the platform turns it into a container image through a **Build**, runs that container, then gives it a URL. The platform also provides a **managed Database**, persistent **Volume** storage, **Custom Domains**, and **Backup and Restore** (`README.md`, `docs/adr/0004-paas-ala-railway.md`).

### A.2 Main functions

| Function group      | Implementation                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Authentication & session | Better Auth + database session (`lib/auth.ts`, `lib/auth-config.ts`)                                            |
| Multi-tenancy       | Organization as tenant, `owner`/`admin`/`member` roles (`GLOSSARY.md`, `lib/platform/organization-management.ts`)    |
| Resource delivery   | Project → Service → Deployment (`lib/platform/projects.ts`, `services.ts`, `deployments.ts`)                         |
| Managed data        | PostgreSQL 16 / MySQL 8 Database with schema+role on a shared server (`lib/platform/databases.ts`, ADR-0012)          |
| Addressing          | Automatic Platform Subdomain and Custom Domain with TXT+DNS verification (`lib/platform/custom-domains.ts`)           |
| Data protection     | Daily backup at 02:00 UTC, 7-day retention, queued Restore (`lib/platform/backups.ts`, `restores.ts`)                 |
| Platform oversight  | Cross-Organization Admin Console (`app/admin/**`, `features/admin/**`)                                               |
| Node oversight      | Heartbeat, host metrics, runtime operations through the Node Agent (`agent/**`, `contracts/agent.openapi.yaml`)       |

### A.3 Scope and system boundary

The system boundary in the diagrams is the **Control Plane** (the Next.js application plus its worker). Four actors sit outside that boundary: **Customer**, **Public Visitor**, **Platform Admin**, and **Server Instance (Node Agent)**. The last three are explained in more detail in Part B because they are not ordinary console users.

> **Deliberately not actors:** worker, scheduler, PostgreSQL, Redis, Caddy, and Cloudflare Tunnel. All of them are internal components or passive infrastructure; they have no interface called from outside the system boundary, so they are not drawn as stick figures.

### A.4 Technical stack (from `README.md` and `package.json`)

Next.js 16 (App Router) + React 19 · Better Auth (PostgreSQL session) · PostgreSQL 16 · Tailwind CSS 4 · Node worker as a separate process · Node Agent in Go · Caddy for TLS/routing · Docker Compose for single-VPS deployment.

### A.5 Assumptions used

There is no module named `InstanceServer` in this repository. The term "Server Instance" is mapped to the **Node Agent** because it meets all the criteria for an external actor (see B.2). The only place the word "Instance" appears in the UI is the title of the Admin Console navigation group holding _Scan Findings_ and _Abuse Reports_ (`features/admin/components/admin-nav.ts`) — that is a menu label, not a system component, so it is not made an actor.

Other assumptions stated openly:

1. **One node.** The current implementation runs on one VPS with one Node Agent; the code supports a node list (`listNodes`) but node selection is still "first node" (`getPrimaryNode`).
2. **OAuth credentials may not exist.** Social authentication is not made a use case of its own because it only appears as a _Coming soon_ button until an admin stores credentials.
3. **The worker is considered part of the Control Plane internals**, so it is not drawn as an actor even though its process is separate, because it has no interface callable from outside and never interacts with users.
4. **Roles are not actors.** `owner`, `admin`, and `member` are roles inside the Customer actor, so they are drawn as a _precondition_ on each use case, not as three stick figures.
5. **Inactive external integrations** (Resend, OTLP collector, billing) get no use case because there is no implementation in the code yet.

---

## B. Actor Identification

### B.1 Customer (Organization Member)

- **Definition:** an authenticated User who is a Member of an Organization (`GLOSSARY.md` — _User_, _Member_).
- **Role:** works inside one active Organization and manages that Organization's resources.
- **Responsibilities:** creates Projects/Services, runs Deployments, configures Environment Variables, Volumes, Databases, Custom Domains, monitors quota, and — if their role is `owner`/`admin` — invites and manages members.
- **Authority limits (from the code):**
  - `member`: may read every resource and **may trigger a Deployment** (`app/api/services/[serviceId]/deployments/route.ts`), but does not see Environment Variable values or Database passwords, does not change configuration, and does not redeploy/cancel.
  - `admin` and `owner`: may change configuration, delete resources, rotate credentials, and restore a Backup.
  - `owner` only: removing/demoting the last owner is forbidden, as is deleting the Organization and removing members (`lib/auth-config.ts`, `app/api/organizations/**`, `app/api/organizations/members/[memberId]/route.ts`).
- **Naming note:** the term "Customer" is used as the actor name because it is the requested term, but this documentation writes it as "Customer (Organization Member)" to match the project's domain terms (`GLOSSARY.md` asks to avoid the word _customer_ for a User).

### B.2 Server Instance (Node Agent) — external system actor

- **Definition:** the `stealth/agent` process (Go) on the hosting node (`agent/cmd/agent/main.go`).
- **Why it meets UML actor criteria:**
  1. It sits **outside** the Control Plane system boundary (separate process, image, and `Dockerfile.agent`).
  2. It **initiates** interaction: it sends a heartbeat every 30 seconds to `POST /api/nodes/heartbeat` (`agent/internal/heartbeat/sender.go`).
  3. It **receives** requests from the Control Plane over a token-bearing HTTP contract (`lib/agent-client.ts`, `contracts/agent.openapi.yaml`), for example `/v1/builds`, `/v1/deployments`, `/v1/services/{id}/start|stop|restart`, `/v1/databases/{id}`, `/v1/backups`, `/v1/restores/{id}`.
  4. It has its own credentials (`AGENT_TOKEN`), not a User session.
- **Use case contribution:** heartbeat, on-demand TLS certificate authorization, and execution of the runtime operations the Control Plane requests (see Figures 8a–8c).
- **Not actors:** the Caddy admin API (programmed by the Agent, it does not interact with the Control Plane), the Docker daemon, internal PostgreSQL/Redis.
- **Boundary note:** Caddy itself calls `GET /api/internal/caddy/ask` for on-demand TLS. That call is made by Caddy, not the Node Agent. In the diagrams that call is attributed to the Server Instance actor because one node runs the Agent and Caddy as one runtime unit, and attributing it to the actor keeps the system boundary clear. In code, the endpoint is authenticated with the same `AGENT_TOKEN` — the token of that node — so the actor attribution is consistent.

### B.3 Public Visitor

An unauthenticated actor for `POST /api/abuse-reports`. Different from a Customer because it has no session, Organization, or authority in the console. Limited by a per-IP _rate limit_ and an arithmetic challenge `3 + 4` (`lib/platform/abuse.ts`, `app/abuse-report/page.tsx`).

### B.4 Platform Admin

A human cross-Organization actor, determined by `PLATFORM_ADMIN_EMAILS` (`lib/platform/platform-admin.ts`, `app/admin/layout.tsx`). It uses the **Admin Console** (`/admin/**`) copied verbatim from stealth-forge (ADR-0008). It does not use the user dashboard and needs no Organization membership.

### B.5 Actors **not** added (and why)

| Candidate               | Why it is not made an actor                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| Worker / scheduler      | Internal Control Plane component (`worker/index.mts`); no external interface                                    |
| Caddy                   | Passive infrastructure; programmed by the Agent through the admin API                                          |
| PostgreSQL, Redis       | Internal storage; Redis is even optional (ADR-0009)                                                            |
| GitHub/Google OAuth     | Optional external provider; appears as a "Coming soon" button when unconfigured, not a system actor             |
| Email provider (Resend) | Not installed yet; the reset link is only written to the server log (`lib/auth-config.ts`)                       |

---

## C. Use Case Identification

Status legend: **✅ working** = has UI + API + real effect; **🟡 partial** = the path exists but is limited/config-dependent; **🚧 planned** = not there yet.

| No    | Use Case Name                           | Actor                         | Activity description                                              | Expected result                                                               | Status                   |
| ----- | --------------------------------------- | ----------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------ |
| UC-01 | Register an Account                     | Customer                      | Fill in username, email, password at `/signup`                    | User created, personal Organization + `owner` Member automatically, session active | ✅                       |
| UC-02 | Sign In                                 | Customer                      | Email/password login, _remember_ option                           | Database session created, redirected to `/dashboard`                          | ✅                       |
| UC-03 | Sign Out                                | Customer                      | Press _Log out_                                                   | Session deleted, back to the login page                                       | ✅                       |
| UC-04 | Reset Password                          | Customer                      | `/forgot-password` → `/reset-password` link                       | New password stored; the link is written to the server log                     | 🟡 (no email yet)        |
| UC-05 | Create an Organization                  | Customer                      | "Create a new organization" form                                  | New Organization with the requester as `owner`                                | ✅                       |
| UC-06 | Select the Active Organization          | Customer                      | Pick an Organization card at `/dashboard/organizations`           | `session.activeOrganizationId` changes                                        | ✅                       |
| UC-07 | Accept an Organization Invitation       | Customer                      | Open `/invite/[id]` then _Accept_                                 | New Member joins the Organization with the invited role                        | ✅                       |
| UC-08 | Update the Organization Identity        | Customer (owner)              | Change the name/slug at `/dashboard/settings`                     | Organization name and slug updated + audit                                    | ✅                       |
| UC-09 | Invite Members                          | Customer (owner/admin)        | _Invite_ modal → `admin`/`member` role                            | 7-day Invitation + invitation URL                                             | ✅                       |
| UC-10 | Change a Member's Role                  | Customer (owner/admin)        | Pick a new role in the member table                               | Member role changes (last owner protected)                                    | ✅                       |
| UC-11 | Remove a Member                         | Customer (owner)              | Confirm member removal                                            | Member is removed from the Organization                                       | ✅                       |
| UC-12 | Cancel an Invitation                    | Customer (owner/admin)        | _Cancel_ in the invitation list                                   | Invitation becomes invalid                                                    | ✅                       |
| UC-13 | Leave an Organization                   | Customer                      | _Leave organization_                                              | Membership removed; active Organization switched                              | ✅                       |
| UC-14 | Delete an Organization                  | Customer (owner)              | Type the Organization name then delete                            | Organization, invitations, and memberships deleted                            | ✅                       |
| UC-15 | Monitor Usage & Quota                   | Customer                      | Open `/dashboard/usage`, the _Refresh_ button                     | Latest CPU/RAM/Volume/DB snapshot and quota status                            | ✅                       |
| UC-16 | Create a Project                        | Customer (owner/admin)        | "New project" modal (name + slug)                                 | Project created (quota 3/Organization)                                        | ✅                       |
| UC-17 | View the Project List                   | Customer                      | `/dashboard/projects` page                                        | Project summary, Service & Database counts                                    | ✅                       |
| UC-18 | Update a Project                        | Customer (owner/admin)        | Project _Settings_ tab → _Save Changes_                           | Project name/slug updated                                                     | ✅                       |
| UC-19 | Delete a Project                        | Customer (owner/admin)        | Type the Project name → _Delete Permanently_                      | Project and its children deleted                                              | ✅                       |
| UC-20 | Create a Service                        | Customer (owner/admin)        | "New Service" modal (repo, branch, Dockerfile, port, health path) | Service + Platform Subdomain created                                          | ✅                       |
| UC-21 | View Service Details                    | Customer                      | Deployments/Environment/Domains/Runtime/Settings tabs             | Status, configuration, and redeploy needs                                     | ✅                       |
| UC-22 | Delete a Service                        | Customer (owner/admin)        | Type the Service name → delete                                    | Service and its runtime cleaned up (best effort)                              | ✅                       |
| UC-23 | Deploy a Service                        | Customer (all roles)          | _Deploy_ button in the Deployments tab                            | Deployment `queued`→`building`→`deploying`→`running`                          | ✅                       |
| UC-24 | Redeploy                                | Customer (owner/admin)        | _Redeploy_ in the Deployment history                              | A new Deployment building the same commit                                     | ✅                       |
| UC-25 | Cancel a Deployment                     | Customer (owner/admin)        | _Cancel_ while a Deployment is active                             | Build stopped, leftover container/image cleaned                              | ✅                       |
| UC-26 | View Build History & Logs               | Customer                      | Open the history then view the logs                               | Deployment history and Build logs (7-day retention)                           | ✅                       |
| UC-27 | Stop a Service                          | Customer (owner/admin)        | _Stop_ in the Runtime tab                                         | Container stopped, hostname stops answering                                   | ✅                       |
| UC-28 | Start a Service                         | Customer (owner/admin)        | _Start_                                                           | The same container comes back (data layer preserved)                          | ✅                       |
| UC-29 | Restart a Service                       | Customer (owner/admin)        | _Restart_                                                         | Container run again without changing configuration                           | ✅                       |
| UC-30 | View the Runtime Log                    | Customer                      | Open the log panel                                                | Container logs stream (tail 200, 500-line buffer)                             | ✅                       |
| UC-31 | Manage Environment Variables            | Customer (owner/admin)        | Add/Change/Delete, _Reveal_ a value                               | Variables stored encrypted; the Service is marked as needing a redeploy       | ✅                       |
| UC-32 | Manage Volumes                          | Customer (owner/admin)        | Add a Volume (mount path, size) / delete                          | Docker Volume prepared on the next Deployment; deleting asks the Agent        | ✅                       |
| UC-33 | Provision a Database                    | Customer (owner/admin)        | Pick an engine (PostgreSQL/MySQL) → _Provision_                    | Schema + role created on the shared server by the Agent; credentials sealed   | ✅                       |
| UC-34 | View Database Details                   | Customer                      | Database tab in the Project                                       | Engine, version, storage usage, phpMyAdmin status                             | ✅                       |
| UC-35 | Reveal a Database Password              | Customer (owner/admin)        | _Reveal_ / copy button                                            | Password returned on request + audit (never in the HTML)                      | ✅                       |
| UC-36 | Rotate Database Credentials             | Customer (owner/admin)        | _Rotate Password_                                                 | Role password changed by the Agent; the Service needs a redeploy              | ✅                       |
| UC-37 | Delete a Database                       | Customer (owner/admin)        | Type the Project name → delete                                    | Schema+role removed by the Agent, then the Database row                       | ✅                       |
| UC-38 | Open phpMyAdmin                         | Customer (owner/admin, MySQL) | _Open phpMyAdmin_                                                 | Single-use 60-second SSO token → phpMyAdmin session                           | ✅ (MySQL)               |
| UC-39 | Add a Custom Domain                     | Customer (owner/admin)        | Add a hostname to the Service                                     | Domain `pending` + TXT/CNAME instructions                                     | ✅                       |
| UC-40 | Verify a Custom Domain                  | Customer (owner/admin)        | _Verify_                                                          | DNS/TXT matches → route installed, certificate `issued`                       | ✅                       |
| UC-41 | Delete a Custom Domain                  | Customer (owner/admin)        | Delete in the Domain list                                         | Route and certificate status cleaned up                                       | ✅                       |
| UC-42 | View the Backup List                    | Customer                      | `/dashboard/backups`                                              | List of Database/Volume/platform Backups + status                             | ✅                       |
| UC-43 | Restore a Backup                        | Customer (owner/admin)        | Type the target name → _Restore_                                  | Restore queued; the related Service stopped then started                      | ✅                       |
| UC-44 | View Restore Status                     | Customer                      | The restore panel                                                 | Status `pending`/`running`/`completed`/`failed`                               | ✅                       |
| UC-45 | Report Abuse Content                    | Public Visitor                | The `/abuse-report` form                                          | Report stored with status `new`                                               | ✅                       |
| UC-46 | View the Platform Overview              | Platform Admin                | The `/admin` page                                                 | Component health, operation counts, latest Deployments                        | ✅                       |
| UC-47 | Monitor Infrastructure                  | Platform Admin                | `/admin/infrastructure`                                           | Node list, workers, and resource charts                                       | ✅                       |
| UC-48 | Browse Logs, Traces & Errors            | Platform Admin                | `/admin/logs`, `/admin/traces`, `/admin/errors`                   | Build log tail, error group list; traces still empty                          | 🟡 (empty traces)        |
| UC-49 | View the Queue & Agent Runs             | Platform Admin                | `/admin/workers`, `/admin/runs`, `/admin/usage`                   | Durable job/operation list and control-plane workload summary                 | ✅                       |
| UC-50 | Manage Incidents                        | Platform Admin                | `/admin/incidents`                                                | Create incidents, change status, add events                                   | ✅                       |
| UC-51 | View the Account List                   | Platform Admin                | `/admin/users`                                                    | Account list, verification status, provider, last sign-in                     | ✅                       |
| UC-52 | Review Scan Findings                    | Platform Admin                | `/admin/findings`                                                 | Trivy/ClamAV findings per Deployment                                          | ✅                       |
| UC-53 | Handle Abuse Reports                    | Platform Admin                | `/admin/abuse-reports`                                            | Report status `new`→`triaged`→`resolved`/`dismissed`                          | ✅                       |
| UC-54 | Suspend a Service/Organization          | Platform Admin                | Suspend/unsuspend actions                                         | Service stopped and answering an administrative 503                           | ✅                       |
| UC-55 | Manage Sign-in Providers & Status Page  | Platform Admin                | `/admin/settings`, `/admin/providers`, `/admin/status`            | OAuth credentials stored (effective after a restart); status page             | 🟡 (some local form state) |
| UC-56 | Send a Node Heartbeat                   | Server Instance               | Send periodically every 30 seconds                                | `node.lastSeenAt`/`capacity` updated; Deployments blocked when unhealthy       | ✅                       |
| UC-57 | Request TLS Certificate Authorization   | Server Instance               | Caddy calls `GET /api/internal/caddy/ask`                         | An `allowed` answer only for legitimate hostnames                             | ✅                       |

### C.1 Feature status summary

**Already working (main):** authentication, organizations & roles, Project, Service, Deployment (trigger/redeploy/cancel/log), runtime start/stop/restart/log, Environment Variables + reveal, Volume, two-engine Database, password reveal, rotation, delete, phpMyAdmin SSO (MySQL), Custom Domain + verification, Backup & Restore, quota, public abuse reports, the whole Admin Console, heartbeat and TLS authorization.

**Built but not finished / configuration-dependent:**

| Feature                        | Actual condition                                                    | Basis                                                          |
| ------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| Password reset                 | The link is only written to the server log; no email delivery yet    | `lib/auth-config.ts` (`sendResetPassword`)                     |
| Email verification             | `requireEmailVerification: false`                                   | `lib/auth-config.ts`                                           |
| Google/GitHub OAuth            | _Coming soon_ button until an admin stores credentials               | `components/auth-form.tsx`, `lib/platform/oauth-providers.ts`  |
| phpMyAdmin                     | MySQL Databases only; PostgreSQL has no such path                    | `lib/platform/databases.ts`, `app/api/phpmyadmin/sso/route.ts` |
| Public Database Proxy          | **Deliberately disabled**; always `409 database_proxy_unsupported`  | `lib/platform/databases.ts`, ADR-0012                          |
| Traces                         | The endpoint answers with an empty list (no OTLP collector yet)      | `app/api/admin/telemetry/traces/route.ts`                      |
| Error group status             | Status changes are validated then acknowledged, not persisted        | `app/api/admin/telemetry/errors/[fingerprint]/status/route.ts` |
| Subscription plan              | Always `free`; plan changes are acknowledged with no plan column     | `app/api/admin/accounts/[accountID]/plan/route.ts`             |
| Admin Settings form            | Some switches/fields are local state only                            | `features/admin/settings/settings-page.tsx`                    |
| Agent catalog / agent execution| Empty catalog, `ready:false`                                        | `app/api/admin/agent-catalog/route.ts`                         |

**Still planned:** transactional email (Resend), active OAuth without configuration, paid billing/plans, telemetry collectors (OTLP logs/traces), auto-deploy through a Git webhook (no webhook code found), profile/avatar, and Redis as a required cache (optional per ADR-0009).

---

## D. Use Case Diagrams

The ten diagrams below split the system per module so it is not crowded. All live in `docs/use-case/diagrams/`.

**Attribution rule for the Server Instance actor in the diagrams.** The Node Agent is only associated with use cases whose **main work runs on the node** — build/deploy, deleting a Service with its container & route, stop/start/restart, container log streaming, Volume, Database schema, Custom Domain verification/deletion, Restore, and suspension. Use cases whose data is **read from the Control Plane's PostgreSQL** (UC-26 Build history & logs, UC-34 Database details, UC-42 Backup list, UC-44 Restore status) are not associated with the Node Agent even though their data once came from the Agent. UC-31 (Environment Variables) is not either: its values are only sent to the Agent as part of UC-23. UC-15 (Usage & Quota) only reads the passive `GET /v1/usage` metric whose failure is tolerated, so it is not drawn as an interaction with the actor.

### Figure 1 — Actor and System Module Map

Shows the four actors and the grouping of the 57 use cases into eight modules. Useful as a navigation map before reading the detailed diagrams: modules 1–5 for the Customer, module 6 for the Public Visitor, module 7 for the Platform Admin, and module 8 for the Server Instance. The Server Instance also draws lines to modules 3, 4, 5, and 7 because some use cases there change state on the node (see Figures 8b–8c).

![Figure 1 — Actor and System Module Map](diagrams/01-overview.svg)

### Figure 2 — Authentication and Onboarding

![Figure 2 — Authentication and Onboarding](diagrams/02-auth.svg)

### Figure 3 — Organization, Team, and Quota

![Figure 3 — Organization, Team, and Quota](diagrams/03-team.svg)

### Figure 4 — Project and Service

![Figure 4 — Project and Service](diagrams/04-project-service.svg)

### Figure 5 — Deployment and Service Runtime

![Figure 5 — Deployment and Service Runtime](diagrams/05-deployment.svg)

### Figure 6 — Database, Custom Domain, and Backup

![Figure 6 — Database, Custom Domain, and Backup](diagrams/06-data.svg)

### Figure 7 — Public Services and the Admin Console

![Figure 7 — Public Services and the Admin Console](diagrams/07-public.svg)

### Figure 8a — Use Cases Initiated by the Node Agent Itself

These two use cases come from the Server Instance: the Node Agent sends a heartbeat every 30 seconds and Caddy requests on-demand TLS certificate authorization. Their arrows are `IS --> use case`, meaning the Node Agent is an actor outside the system boundary interacting with system functions, not part of the system.

![Figure 8a — Use Cases Initiated by the Node Agent Itself](diagrams/08a-node-initiated.svg)

### Figure 8b — Runtime Operations Requested by the Control Plane

Operations that change a container or route: deploy/redeploy/cancel, delete a Service, stop/start/restart, runtime logs, and Volume. The use cases are the same as in Figures 4 and 5, but here the system actor side is drawn.

![Figure 8b — Runtime Operations Requested by the Control Plane](diagrams/08b-node-runtime.svg)

### Figure 8c — Data and Suspension Requested by the Control Plane

Operations that touch data or public traffic: provision/rotate/delete a Database, verify and delete a Custom Domain, Restore a Backup, and suspend a Service. Some of these use cases also appear in Figures 6 and 7.

![Figure 8c — Data and Suspension Requested by the Control Plane](diagrams/08c-node-data-platform.svg)

---

## E. Description of Each Use Case

Format: **Actor · Goal · Precondition · Main flow · Alternative flow · End condition.**
Because there are 57, use cases with a similar pattern are grouped in one block but still described one by one.

### E.1 Authentication and Onboarding Module

#### UC-01 Register an Account

- **Actor:** Customer (not yet authenticated)
- **Goal:** create an account and the first workspace.
- **Precondition:** no session yet; a valid username, email, password.
- **Main flow:** open `/signup` → fill username/email/password → `signUp.email` → the `platform_create_personal_organization` trigger creates a personal Organization → an `owner` Member is created → a session is created → redirect to the dashboard.
- **Alternative flow:** email/username already used → error message, account not created.
- **End condition:** User, personal Organization, and `owner` Member exist; session active.

#### UC-02 Sign In

- **Actor:** Customer
- **Goal:** obtain a session.
- **Precondition:** a registered account.
- **Main flow:** `/login` → email+password → Better Auth verifies → a database session is created (30 days, daily refresh) → `/dashboard`.
- **Alternative flow:** wrong credentials → error without a session; an OAuth provider not yet configured → _Coming soon_ button.
- **End condition:** active session with `activeOrganizationId` when present.

#### UC-03 Sign Out

- **Actor:** Customer · **Precondition:** active session.
- **Main flow:** user menu → _Log out_ → `signOut` → session deleted → `/`.
- **End condition:** no session.

#### UC-04 Reset Password

- **Actor:** Customer · **Precondition:** an account with an email.
- **Main flow:** `/forgot-password` → Better Auth creates a token & URL → `sendResetPassword` writes the link to the server log + audit → the user opens `/reset-password` → the new password is stored.
- **Alternative flow:** no email service yet, so the link has to be taken from the administrator log.
- **End condition:** the new password is in effect; the link expires in 1 hour.

#### UC-05 Create an Organization

- **Actor:** Customer · **Precondition:** active session.
- **Main flow:** `/dashboard/organizations` → _Create organization_ → fill the name → `organization.create` with a unique slug → the Organization appears.
- **Alternative flow:** the name produces an empty slug → validation rejects it.
- **End condition:** a new Organization with the requester as `owner`.

#### UC-06 Select the Active Organization

- **Actor:** Customer · **Precondition:** a Member of at least one Organization.
- **Main flow:** pick an Organization card → `setActive` → `activeOrganizationId` changes → `router.refresh`.
- **Alternative flow:** no Organization → the dashboard shows onboarding.
- **End condition:** all dashboard data follows the active Organization.

#### UC-07 Accept an Organization Invitation

- **Actor:** Customer · **Precondition:** active session and a `pending` invitation.
- **Main flow:** open `/invite/[id]` → `getInvitation` shows the Organization name and role → _Accept_ → Member created → audit `member.joined`.
- **Alternative flow:** not logged in → redirected to login with `returnTo`; expired invitation → "invalid or expired" message.
- **End condition:** the new membership is active.

### E.2 Organization, Team, and Quota Module

#### UC-08 Update the Organization Identity

- **Actor:** Customer (`owner`) · **Precondition:** active Organization, owner role.
- **Main flow:** `/dashboard/settings` → change the name → _Save_ → `organization.update` → audit `organization.updated`.
- **Alternative flow:** conflicting slug/bad format → error message.
- **End condition:** the new name/slug is stored.

#### UC-09 Invite Members

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** sufficient role.
- **Main flow:** Team tab → _Invite_ → email + role → `inviteMember` → the `/invite/<id>` link is valid for 7 days.
- **Alternative flow:** the email is already a Member of the Organization → rejected.
- **End condition:** a `pending` Invitation that can be shared.

#### UC-10 Change a Member's Role

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** the target is a Member.
- **Main flow:** change the role selection → `PATCH /api/organizations/members/[id]` → only `admin`/`member` accepted.
- **Alternative flow:** demoting the last owner → the `beforeUpdateMemberRole` hook rejects it.
- **End condition:** the role is stored + audit.

#### UC-11 Remove a Member

- **Actor:** Customer (`owner`) · **Precondition:** owner role.
- **Main flow:** _Remove_ → confirm → `DELETE /api/organizations/members/[id]`.
- **Alternative flow:** last owner → `beforeRemoveMember` rejects it.
- **End condition:** the Member leaves the Organization.

#### UC-12 Cancel an Invitation

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** a `pending` invitation exists.
- **Main flow:** _Cancel_ → `cancelInvitation` → audit `invitation.cancelled`.
- **End condition:** the invitation link is invalid.

#### UC-13 Leave an Organization

- **Actor:** Customer · **Precondition:** a Member (not the sole owner).
- **Main flow:** _Leave_ → `POST /api/organizations/leave` → `leaveOrganization` → audit `member.left` → the active Organization is switched.
- **Alternative flow:** last owner → rejected.
- **End condition:** the membership is gone.

#### UC-14 Delete an Organization

- **Actor:** Customer (`owner`) · **Precondition:** owner, the Organization name known.
- **Main flow:** _Danger zone_ → type the name → confirm → `deleteOrganizationWithConfirmation` → sessions/invitations/members/organization deleted in one transaction.
- **Alternative flow:** the confirmation text does not match → the transaction is cancelled.
- **End condition:** the Organization is gone; the user enters the onboarding flow.

#### UC-15 Monitor Usage & Quota

- **Actor:** Customer · **Precondition:** active Organization.
- **Main flow:** open `/dashboard/usage` → `GET /api/usage` forces `refreshOrganizationUsage` (reading `GET /v1/usage` from the Agent once for the whole node) → shows CPU, RAM, Volume, Database, and quota (3 Projects, 5 Services, 2 Services/Project, 1 Database/Project, 0.5 vCPU, 512 MB, 1 GB Volume, 1 GB Database, 7-day log retention). The worker also refreshes every Organization every 5 minutes.
- **Alternative flow:** the node is unhealthy/unreachable → `loadAgentUsage` logs the error and returns `null`, so the last snapshot is still shown without failing the page.
- **End condition:** the latest snapshot is recorded.

### E.3 Project and Service Module

#### UC-16 Create a Project

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** session, Project quota < 3.
- **Main flow:** `/dashboard/projects` → _New project_ → name (+slug) → `createProject` → audit `project.created`.
- **Alternative flow:** quota full → `409 quota_exceeded`; invalid slug → `400`.
- **End condition:** an `empty` Project appears in the list.

#### UC-17 View the Project List

- **Actor:** Customer · **Precondition:** active Organization.
- **Main flow:** the page loads `listProjects` → Project cards with Service/Database counts and engine.
- **End condition:** data read; no change.

#### UC-18 Update a Project

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** the Project exists.
- **Main flow:** _Settings_ tab → change the name/slug → _Save Changes_ → `PATCH /api/projects/[id]` → audit `project.updated`.
- **Alternative flow:** conflicting slug/bad format → error, old data kept.
- **End condition:** the Project is updated.

#### UC-19 Delete a Project

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** the Project name known.
- **Main flow:** type the name → _Delete Permanently_ → `deleteProject` → audit `project.deleted`.
- **Alternative flow:** text does not match → `confirmation_mismatch`.
- **Runtime note:** Service/Database/Volume/Domain rows are deleted through `ON DELETE CASCADE`, but their containers and routes are **not** deleted in this request. The Server Instance cleans them up during _Cleanup_/`reconcile` (leftover candidate containers, old images, orphan Volumes, routes whose upstream is gone), so the node gets tidy again without waiting for the Control Plane.
- **End condition:** the Project and its children are deleted; the leftover runtime is cleaned by the Agent on the next cycle.

#### UC-20 Create a Service

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** the Project exists, Service quota (2/Project, 5/Organization) available.
- **Main flow:** _New Service_ → HTTPS repo URL, branch, Dockerfile, port, health path → `createService` → a unique Platform Subdomain is created → audit.
- **Alternative flow:** the repo is not HTTPS/contains credentials → rejected; hostname conflict → retried with a new short id.
- **End condition:** a `not_deployed` Service ready to deploy.

#### UC-21 View Service Details

- **Actor:** Customer · **Precondition:** a Service owned by the Organization.
- **Main flow:** open `/dashboard/services/[id]` → Deployments, Environment, Domains, Runtime, Settings tabs; a `needsRedeploy` marker when the configuration changed.
- **End condition:** information read.

#### UC-22 Delete a Service

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** the Service name known.
- **Main flow:** type the name → delete → the Service row is deleted → the Control Plane asks the Agent to delete the container & route (best effort).
- **Alternative flow:** the Agent is unreachable → deletion still succeeds, and the leftover runtime is logged.
- **End condition:** the Service is gone from the list.

### E.4 Deployment and Runtime Module

#### UC-23 Deploy a Service

- **Actor:** Customer (all roles), Server Instance
- **Precondition:** the node is healthy (fresh heartbeat), no active Deployment, the Service is not `suspended`.
- **Main flow:** _Deploy_ → `triggerDeployment` creates a `queued` Deployment + Build Job → the worker claims the job → calls the Agent `/v1/builds` → Build logs stream → the Agent `/v1/deployments` runs the candidate container, health check, then moves the route → Deployment `running`; image scan queued.
- **Alternative flow:** (a) node unhealthy → `409 node_unhealthy`; (b) an active Deployment already exists → `409 deployment_in_progress`; (c) build/health fails → Deployment `failed`, the old container keeps serving.
- **End condition:** the new version serves the Platform Subdomain, or the old version keeps running with a recorded failure.

#### UC-24 Redeploy

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** a past Deployment exists.
- **Main flow:** pick a Deployment → _Redeploy_ → `redeployDeployment` creates a new Deployment for the same commit → when a Build Job is queued, the UC-23 flow runs.
- **Alternative flow:** the commit can no longer be fetched → Build `failed`.
- **End condition:** a new Deployment with the pinned commit.

#### UC-25 Cancel a Deployment

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** Deployment `queued`/`building`.
- **Main flow:** _Cancel_ → `cancelDeployment` → Agent `/v1/deployments/{id}/cancel` stops the build and cleans up leftover containers and images; the Service route already serving is untouched.
- **Alternative flow:** (a) status is already `deploying`/`running`/`failed`/`cancelled` → `409 deployment_not_cancellable`; (b) the Agent is unreachable → the Deployment is still marked `cancelled` (so the worker does not build it), and leftover containers are cleaned during the Agent's _startup Cleanup_.
- **End condition:** Deployment `cancelled`; the Service returns to `running` if an old Deployment is still serving, or `not_deployed` if this was the first attempt.

#### UC-26 View Build History & Logs

- **Actor:** Customer · **Precondition:** Deployment history exists.
- **Main flow:** the Deployments panel loads the history and Build logs (NDJSON) kept for up to 7 days.
- **End condition:** history and logs read.

#### UC-27 Stop a Service

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Main flow:** _Stop_ → the Control Plane calls the Agent `/v1/services/{id}/stop` → the Service status is copied from the Agent (`stopped`) and the route stops answering; the container is not deleted.
- **Alternative flow:** (a) no container yet → `409 service_not_running`; (b) the Agent fails/500 → `502 agent_unavailable`, the Service status does not change.
- **End condition:** the container is stopped without being deleted.

#### UC-28 Start a Service

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Main flow:** _Start_ → Agent `/start` → the same container comes back → the Service status is copied (`running`).
- **Alternative flow:** no container yet → `409 service_not_running`.
- **End condition:** status `running`.

#### UC-29 Restart a Service

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Main flow:** _Restart_ → Agent `/restart` → the configuration does not change.
- **Alternative flow:** no container yet → `409 service_not_running`.
- **End condition:** the container is run again.

#### UC-30 View the Runtime Log

- **Actor:** Customer, Server Instance
- **Main flow:** open the log panel → the Control Plane forwards `GET` to the Agent `/v1/services/{id}/logs?tail=200` (capped at `1000`) → the Agent streams container lines as NDJSON (`Content-Type: application/x-ndjson`, `Cache-Control: no-store`) with the container's original timestamp → the panel keeps up to 500 lines; the stream closes when the panel closes.
- **Alternative flow:** the Service has no container yet → `409 service_not_running` (checked before the stream opens, so the dashboard does not wait on an empty stream).
- **End condition:** no state change.

#### UC-31 Manage Environment Variables

- **Actor:** Customer (`owner`/`admin`)
- **Precondition:** the Service exists; `ENV_ENCRYPTION_KEY` set for storage.
- **Actor note:** the Server Instance only receives the variable values as part of the next Deployment (UC-23), so it is not directly associated with this use case.
- **Main flow:** add/change a variable → the value is sealed (AES) → the audit records the _key_ without the value → the Service revision increments (`needsRedeploy`). _Reveal_ uses `POST .../reveal` (owner/admin) and always `no-store`.
- **Alternative flow:** the encryption key is not set → `503 encryption_not_configured`; `member` role → 403.
- **End condition:** variables stored; the new values take effect after a Deployment.

#### UC-32 Manage Volumes

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** the Service has no Volume yet (at most one).
- **Main flow:** add a Volume (absolute mount path, `sizeMb` 1–1024) → the Service revision increments (`needsRedeploy`) → the Agent creates the Volume on Deployment; delete → the Control Plane asks the Agent to delete the Volume first.
- **Alternative flow:** the Volume already exists → `409 volume_exists`; size outside 1–1024 MB or a relative mount path → `422 validation_error`; the Service is still running → the Agent answers `409` and the Control Plane forwards it as `409 volume_in_use` ("Stop the Service before deleting its Volume"); the Agent fails → `502 volume_removal_failed` and the row is kept so it can be retried.
- **End condition:** the Volume is attached/deleted.

### E.5 Database, Domain, and Backup Module

#### UC-33 Provision a Database

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** the Project has no Database yet; quota 1 Database/Project.
- **Main flow:** pick an engine (PostgreSQL 16 default / MySQL 8) → _Provision_ → the Control Plane seals the password → the Agent creates the schema+role on the shared server → the Database row is stored → audit.
- **Alternative flow:** the Agent fails → `502 database_provisioning_failed`, the row is rolled back.
- **End condition:** the Database is `running`; the Services in that Project get `DATABASE_URL`.

#### UC-34 View Database Details

- **Actor:** Customer · **Precondition:** the Database exists.
- **Main flow:** the Database tab shows engine, version, used/limit storage, private hostname, phpMyAdmin status (MySQL). A `member` Member does not receive the connection string.
- **End condition:** information read.

#### UC-35 Reveal a Database Password

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** the Database exists.
- **Main flow:** _Reveal_ → `GET .../database/password` → the password is decrypted → audit `database.password_revealed` (the value is not recorded).
- **Alternative flow:** member role → 403.
- **End condition:** the password appears briefly in the client.

#### UC-36 Rotate Database Credentials

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Main flow:** _Rotate Password_ → generate a random password → Agent `/v1/databases/{id}/rotate` → the sealed value is replaced → audit.
- **Alternative flow:** the Database is not running → `409 database_not_running`.
- **End condition:** the old password no longer works; the Service needs a redeploy.

#### UC-37 Delete a Database

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** the Project name known.
- **Main flow:** type the Project name → delete → the Agent deletes the schema+role → the row is deleted → the Project revision increments.
- **Alternative flow:** the Agent fails → `502 database_removal_failed`, the data is not deleted.
- **End condition:** the Database is gone; `DATABASE_URL` is removed on the next deploy.

#### UC-38 Open phpMyAdmin

- **Actor:** Customer (`owner`/`admin`, MySQL)
- **Precondition:** MySQL engine, `phpMyAdmin.enabled` true for that Database.
- **Main flow:** _Open phpMyAdmin_ → `POST .../database/phpmyadmin` issues a signed single-use 60-second token and returns `https://<pma-host>/_sso?token=…` → the Control Plane verifies the token, reads the tenant credentials, logs in to phpMyAdmin server-side → phpMyAdmin's `__Secure-*` cookie is passed to the browser → the browser enters the UI.
- **Alternative flow:** the token expired/has been used → failure page; PostgreSQL engine → `409 phpmyadmin_unsupported`.
- **End condition:** an active phpMyAdmin session without the password ever touching the browser; the password is never sent to the client.

#### UC-39 Add a Custom Domain

- **Actor:** Customer (`owner`/`admin`) · **Precondition:** the Service exists.
- **Main flow:** add a hostname → a `pending` row + verification token + TXT/CNAME instructions.
- **Alternative flow:** the Service already has a Custom Domain → `409 custom_domain_exists` (one domain per Service, enforced by `UNIQUE "serviceId"`).
- **End condition:** domain `pending`.

#### UC-40 Verify a Custom Domain

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** the TXT record has been published, the Service is running.
- **Main flow:** _Verify_ → check the `_stealth-verify.<host>` TXT and DNS resolution → Agent `PUT /v1/services/{id}/hostnames/{host}` → status `active`, certificate `issued`.
- **Alternative flow:** wrong TXT/DNS → status `failed` + a reason (HTTP 200, not 500); the Service is not running yet → `409 service_not_running`.
- **End condition:** the domain serves traffic with TLS.

#### UC-41 Delete a Custom Domain

- **Actor:** Customer (`owner`/`admin`)
- **Main flow:** delete → the Control Plane asks the Agent to delete the route first → the row is gone → audit.
- **Alternative flow:** the Agent fails → the deletion is cancelled so the route does not dangle.
- **End condition:** the domain is no longer pointed anywhere.

#### UC-42 View the Backup List

- **Actor:** Customer · **Precondition:** active Organization.
- **Main flow:** open `/dashboard/backups` → the list of Database, Volume, and platform Backups + status + validity (7 days) + storage type.
- **End condition:** information read.

#### UC-43 Restore a Backup

- **Actor:** Customer (`owner`/`admin`), Server Instance
- **Precondition:** Backup `completed`, the artifact is available, the target is not `platform`.
- **Main flow:** _Restore_ → type the target name → `createRestore` creates a Restore + Job → worker: stop the related Service → Agent `/v1/restores/{id}` → start it again.
- **Alternative flow:** wrong name → `confirmation_mismatch`; platform backup → `backup_not_restorable`; backup not finished → `409`.
- **End condition:** data restored; the Service runs again.

#### UC-44 View Restore Status

- **Actor:** Customer · **Precondition:** a Restore exists.
- **Main flow:** the panel shows `pending`/`running`/`completed`/`failed` and the failure message.
- **End condition:** status read.

### E.6 Public Services

#### UC-45 Report Abuse Content

- **Actor:** Public Visitor · **Precondition:** no session needed.
- **Main flow:** `/abuse-report` → target URL (max 2048 characters), category (`malware`/`phishing`/`spam`/`copyright`/`other`), description (max 5000 characters), optional email, answer to `3 + 4` → `POST /api/abuse-reports` → report `new`.
- **Alternative flow:** (a) the answer is not `7` → `400 challenge_failed`; (b) invalid URL/category/description → `400 invalid_report`; (c) exceeding **three reports per hour per IP** (rolling window) → `429 rate_limited` (`lib/platform/abuse.ts`).
- **End condition:** the report enters the admin queue.

### E.7 Admin Console (Platform Admin)

#### UC-46 View the Platform Overview

- **Actor:** Platform Admin · **Precondition:** an admin-listed email.
- **Main flow:** `/admin` → api/postgres/redis/agent health, operation counts, latest cross-Project Deployments.
- **End condition:** summary read.

#### UC-47 Monitor Infrastructure

- **Actor:** Platform Admin
- **Main flow:** `/admin/infrastructure` shows nodes, workers, and resource charts from host metric samples.
- **End condition:** information read.

#### UC-48 Browse Logs, Traces & Errors

- **Actor:** Platform Admin
- **Main flow:** `/admin/logs` reads the `build_log` tail through `GET /api/admin/telemetry/logs` (filters `from`/`to`/`service`/`query`/level, `limit` defaults to 250 and maxes at 1000; the level is derived from the text because `build_log` has no level column); `/admin/errors` groups Deployment/Job failures per fingerprint; `/admin/traces` answers with an empty list.
- **Alternative flow:** no OTLP collector yet → the trace page shows an empty state.
- **End condition:** information read; error group status changes are validated but not persisted.

#### UC-49 View the Queue & Agent Runs

- **Actor:** Platform Admin · **Main flow:** `/admin/workers` (Execution Queue) and `/admin/runs` (Agent Runs) show cross-Organization durable jobs/operations with time filters; `/admin/usage` summarizes control-plane workload (Deployments, executions, jobs) over the same time window.
- **End condition:** information read.

#### UC-50 Manage Incidents

- **Actor:** Platform Admin
- **Main flow:** create an incident (title, severity `info`/`warning`/`critical`, status, related Service, message) → change status (`investigating`→`identified`→`monitoring`→`resolved`) → add events.
- **Alternative flow:** invalid field → `422 validation_error`.
- **End condition:** the incident is recorded and appears on the Status Page.

#### UC-51 View the Account List

- **Actor:** Platform Admin · **Main flow:** `/admin/users` shows accounts, verification status, provider, last sign-in, plan (`free`).
- **End condition:** information read. Plan changes are only acknowledged (there is no plan column yet).

#### UC-52 Review Scan Findings

- **Actor:** Platform Admin · **Main flow:** `/admin/findings` shows Trivy/ClamAV findings per Deployment, with urgency/severity filters.
- **End condition:** information read; scanning is _advisory_ (it does not suspend a Service).

#### UC-53 Handle Abuse Reports

- **Actor:** Platform Admin · **Main flow:** `/admin/abuse-reports` → change the status `new`/`triaged`/`resolved`/`dismissed` → platform audit.
- **End condition:** the report is handled.

#### UC-54 Suspend a Service/Organization

- **Actor:** Platform Admin
- **Precondition:** Platform Admin.
- **Main flow:** suspend a Service → Agent `/v1/services/{id}/suspend` installs an administrative 503 route then stops the container; suspend an Organization → all of its Services are suspended. Unsuspend restores the previous status and starts the container only if the previous status was `running`.
- **Alternative flow:** (a) the Agent fails → `502 agent_unavailable` and the transaction is _rolled back_ so the status does not change; (b) the Service has no container yet (the Agent answers 404) → still treated as success because there is no route to suspend; (c) unsuspending a Service while the Organization is still suspended → `409 organization_suspended`.
- **End condition:** the resource does not serve the public (administrative 503).

#### UC-55 Manage Sign-in Providers & the Status Page

- **Actor:** Platform Admin
- **Main flow:** `/admin/settings` stores the GitHub/Google client ID/secret (secret encrypted, write-only); `/admin/providers` shows the catalog (empty); `/admin/status` summarizes components and active incidents.
- **Alternative flow:** local fields on the Settings form are not persisted.
- **End condition:** credentials stored and effective after a Control Plane restart.

### E.8 Node Runtime

#### UC-56 Send a Node Heartbeat

- **Actor:** Server Instance · **Precondition:** the same `AGENT_TOKEN` on both sides.
- **Main flow:** the Agent every 30 seconds → `POST /api/nodes/heartbeat` with a bearer token → the Control Plane verifies the token hash → updates `node`.
- **Alternative flow:** (a) wrong token → `401 unauthenticated`; (b) a heartbeat staler than `NODE_HEARTBEAT_TIMEOUT_MS` (90 seconds, `lib/platform/nodes.ts`) → the node is considered unhealthy and new Deployments are blocked with `409 node_unhealthy`.
- **End condition:** the node status and capacity are current.

#### UC-57 Request TLS Certificate Authorization

- **Actor:** Server Instance · **Precondition:** `AGENT_TOKEN` in the query string.
- **Main flow:** Caddy _on-demand TLS_ on the node calls `GET /api/internal/caddy/ask?token=…&domain=…` → the Control Plane checks the token then `isCertificateHostnameAllowed` → `200 {allowed:true}` only for a Platform Subdomain, a Custom Domain with status `active`, a MySQL phpMyAdmin hostname, or the internal name `caddy`/`TUNNEL_ORIGIN_HOSTNAME` (Cloudflare Tunnel SNI).
- **Alternative flow:** (a) the token does not match → `401 {allowed:false}`; (b) an illegitimate hostname → `403 {allowed:false}`.
- **End condition:** certificates are only issued for legitimate hostnames.

---

## F. Use Case Relationships

### F.1 Associations (actor–use case)

An association is used for every direct interaction. Note that **the Customer is associated with use cases that have different role requirements**; a role requirement is not drawn as an extra actor but as a _precondition_ in Part E. The reason: `owner`, `admin`, and `member` are roles inside one actor (Customer), not different users outside the system.

The Server Instance association is deliberately limited to use cases that change state on the node:

| Group                             | Use cases                                              |
| --------------------------------- | ------------------------------------------------------ |
| Initiated by the Node Agent itself | UC-56, UC-57                                          |
| Container, route, and suspension  | UC-22, UC-23, UC-24, UC-25, UC-27, UC-28, UC-29, UC-54 |
| Logs and storage                  | UC-30 (container log stream), UC-32 (Volume)           |
| Database, domain, and Backup      | UC-33, UC-36, UC-37, UC-40, UC-41, UC-43               |

Read-only use cases — UC-26 (Build logs from PostgreSQL), UC-34, UC-42, UC-44 — are not associated with the Node Agent. UC-31 (Environment Variables) is not either, because its values are only sent to the Agent while UC-23 runs.

### F.2 `<<include>>`

Used only when a use case **always** runs another use case:

| Source                       | Target                | Reason                                                 |
| ---------------------------- | --------------------- | ------------------------------------------------------ |
| UC-07 Accept an Invitation   | UC-02 Sign In         | Accepting an invitation always needs a linked session  |

### F.3 `<<extend>>`

Used only for **optional/conditional** behavior that extends a base use case at a clear point:

| Source                            | Target                        | Extension condition                                  |
| --------------------------------- | ----------------------------- | ---------------------------------------------------- |
| UC-35 Reveal a Database Password  | UC-34 View Database Details   | The password is only requested when the user presses _Reveal_ |
| UC-40 Verify a Custom Domain      | UC-39 Add a Custom Domain     | Verification only runs after the DNS record is ready  |
| UC-25 Cancel a Deployment         | UC-23 Deploy a Service        | Cancellation is only available while a Deployment is active |

Relationships **deliberately not** used: `UC-24 Redeploy → UC-23` as an `include` (redeploy creates a new Deployment but is not a mandatory part of the normal deploy flow), and the Service→Project association as an `include` (the Project is a _precondition_, not a step that always executes).

### F.4 Generalization

Not used. No use case is genuinely a specialization of another in the implementation; forcing one would deviate from the code.

---

## G. Conclusion

1. **Customer** is the main actor with 44 use cases. It works **always in the context of one active Organization**, and its authority is limited per role: `member` reads and may trigger a Deployment, while `admin`/`owner` change configuration, delete resources, and manage the team. This restriction is enforced in layers: the UI hides tabs, routes use `withOrg(...)`/`requireOrganizationRole(...)`, and the Better Auth hooks protect the last owner.
2. **Server Instance (Node Agent)** is an **external system actor**, not an internal component. It meets the actor criteria because it is outside the system boundary, initiates interactions (heartbeat, TLS certificate requests), and receives commands through a token-bearing HTTP contract. It never appears as a stick figure inside the system boundary, but outside it — per the UML rule for external system actors.
3. **The end-to-end flow** for the core feature runs like this: the Customer creates a Project → Service → presses _Deploy_ → the Control Plane writes the Deployment + Build Job → the **worker** (internal, not an actor) claims the job → calls the **Server Instance** to Build → the Server Instance builds the image and runs the container → the Control Plane moves the route in Caddy and records the Deployment as `running`. Database, Volume, Domain, and Backup follow the same pattern: decisions and data live in the Control Plane, Docker/routing execution lives in the Server Instance.
4. **The other two actors** only appear on specific surfaces: **Public Visitor** for abuse reporting, and **Platform Admin** for the cross-Organization Admin Console. There is no basis in the code to add another actor.
5. **Honest limitations:** empty traces, a plan that is always `free`, password reset that does not send email yet, OAuth waiting on credentials, and a Public Database Proxy that is deliberately disabled. All are marked 🟡/🚧 in Part C so the documentation does not promise features that do not exist yet.

---

## Appendix — Use Case to Implementation File Map

| Use Case     | Key files                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| UC-01…UC-07  | `components/auth-form.tsx`, `lib/auth-config.ts`, `database/migrations/0003_personal_organization.sql`, `app/invite/**`                           |
| UC-08…UC-14  | `app/dashboard/settings/page.tsx`, `app/dashboard/members/page.tsx`, `app/api/organizations/**`, `lib/platform/organization-management.ts`        |
| UC-15        | `app/dashboard/usage/page.tsx`, `app/api/usage/route.ts`, `lib/platform/usage.ts`, `quota.ts`                                                     |
| UC-16…UC-22  | `app/dashboard/projects/**`, `app/dashboard/services/**`, `app/api/projects/**`, `app/api/services/**`, `lib/platform/projects.ts`, `services.ts` |
| UC-23…UC-26  | `lib/platform/deployments.ts`, `worker/index.mts`, `lib/agent-client.ts`, `contracts/agent.openapi.yaml`                                          |
| UC-27…UC-30  | `app/api/services/[serviceId]/{start,stop,restart,runtime,logs}/route.ts`, `lib/platform/runtime.ts`                                              |
| UC-31, UC-32 | `lib/platform/environment-variables.ts`, `volumes.ts`, `secrets.ts`, `revisions.ts`                                                               |
| UC-33…UC-38  | `lib/platform/databases.ts`, `phpmyadmin-sso.ts`, `app/api/projects/[projectId]/database/**`                                                      |
| UC-39…UC-41  | `lib/platform/custom-domains.ts`, `app/dashboard/domains/page.tsx`, `app/api/services/[serviceId]/custom-domain/**`                               |
| UC-42…UC-44  | `lib/platform/backups.ts`, `restores.ts`, `app/dashboard/backups/page.tsx`                                                                        |
| UC-45        | `app/abuse-report/page.tsx`, `app/api/abuse-reports/route.ts`, `lib/platform/abuse.ts`                                                            |
| UC-46…UC-55  | `app/admin/**`, `features/admin/**`, `app/api/admin/**`, `lib/platform/admin-*.ts`, `suspensions.ts`, `scans.ts`                                  |
| UC-56, UC-57 | `agent/internal/heartbeat/sender.go`, `app/api/nodes/heartbeat/route.ts`, `app/api/internal/caddy/ask/route.ts`, `lib/platform/nodes.ts`          |
