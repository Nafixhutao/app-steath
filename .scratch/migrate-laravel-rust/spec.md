# Migrating Stealth to Laravel for Rust

Status: Phase 0 done, Phase 1 in progress — pure Laravel auth (bcrypt)
Date: 2026-12-03
Target: https://github.com/laravel/rust (Laravel for Rust, beta 0.x)

## 0. Decisions already made

| Question      | Answer                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------- |
| Framework     | **Laravel for Rust** (Axum + Inertia + React), not Laravel PHP                            |
| Scope         | **Every component**                                                                       |
| Technical direction | **Follow the Laravel for Rust flow**: built-in Inertia, models, migrations, queue, auth, testing |
| Code location | **`laravel/` in this repo**                                                               |
| Cutover       | Left to the framework flow; the plan is one maintenance window                            |
| Legacy users  | **Deleted**; auth uses a pure Laravel guard (bcrypt), with no Better Auth hash verifier   |

## 1. What "everything" means

All the code that runs today as the Control Plane, the worker, and the two supporting
Rust services moves into a single `laravel/` codebase:

| Now                           | LOC         | Target                                                               |
| ----------------------------- | ----------- | -------------------------------------------------------------------- |
| `app/`, `components/`, `lib/` | ~49,700 TS  | Inertia pages + Rust handlers + models                               |
| `worker/`                     | ~700 TS     | `laravel queue:work` + scheduled tasks                               |
| `assistant-agent/`            | ~5,900 Rust | AI Chat module inside the application (queue + SSE)                  |
| `agent-runtime/`              | ~2,700 Rust | AI Agent module inside the application, except Codex execution       |
| `agent/` (Go)                 | ~19,700 Go  | Node Agent rewritten in Rust                                         |
| `database/migrations/`        | 33 SQL      | The physical schema is preserved; new migrations use the Rust schema builder |
| `tests/`                      | 40 files    | Laravel feature tests + a scenario parity suite                      |

Two **process boundaries** stay in place for security reasons, even though their code
is standardized too:

1. **The process holding `/var/run/docker.sock`.** The Control Plane must not hold
   that socket; this is an existing architecture decision and does not change.
2. **The process that runs `codex` against customer code.** It holds no platform
   credentials and must not ride along in the web container.

Both stay separate binaries/containers, rewritten with the same workspace, config,
and style. If "everything" means folding both into the web process, that is a
separate security decision and this plan does not do it.

## 2. Facts that shape the plan

- **93 route files, 121 handlers, 37 pages, 123 client components.** The old API uses
  the envelope `{ data }` / `{ error }`; after the migration most of it is replaced by
  Inertia props. Only the health check and the streams (logs, chat, agent events)
  stay JSON.
- **The PostgreSQL schema is the contract.** The Better Auth tables use quoted
  camelCase names (`"user"`, `"session"`, `"account"`, `"organization"`, `"member"`)
  and `text` ids. Laravel for Rust supports this through `#[model(table = "user")]` and
  `#[column("createdAt")]`, so the schema does not need renaming at cutover.
- **Legacy users are deleted, not migrated.** The old passwords use scrypt
  (`salt_hex:key_hex`), which cannot be converted to bcrypt without the plaintext. Per
  the decision, the old `user`/`account` rows and their tenants are purged at cutover;
  the `password` and `remember_token` columns are added to `"user"` by an additive
  migration, and every new account uses Laravel bcrypt.
- **Secrets use AES-256-GCM** `v1.<iv>.<tag>.<ciphertext>` with a 32-byte
  `ENV_ENCRYPTION_KEY`. The Rust implementation must be byte-compatible.
- **Better Auth sessions are not compatible.** Every old session ends at cutover;
  since the legacy users are deleted, no session or password carries over.
- **`features/admin/**` is protected by ADR-0008.** The files import `next/link`,
  `next/image`, `next/navigation`; the solution is a module alias in Vite, not editing
  the files.
- **Old tests import handlers directly.** After the move, tests are written with the
  Laravel helpers (`app.get`, `acting_as`, `assert_see`), and parity is kept through
  end-to-end scenarios, not function calls.
- **Build concurrency is one per node** and the `job` table is read by `/admin/runs`.
  That semantic must stay, even though the implementation moves to the Laravel queue.

## 3. Principles

1. **Schema first, table names later.** Keep the physical schema at cutover;
   normalizing table/column names to Laravel conventions happens as a separate
   migration once production is stable.
2. **Inertia is the main path.** Pages receive props from the handler; forms use
   `useForm`. The JSON API is not kept except for streams and health.
3. **Security boundaries are not loosened.** The Docker socket and customer code
   execution stay in separate processes.
4. **One database writer.** The old worker and the new worker are never run at the
   same time.
5. **Parity is measured.** Every phase has passing criteria that can be run.
6. **Production stays on Next.js until cutover.** A deliberate exception to the deploy
   rule in `AGENTS.md`.

## 4. Target structure

Following the official Laravel for Rust layout:

```
laravel/
├── src/
│   ├── app.rs                 # Application::configure, auth, routing, middleware
│   ├── routes/{web,api,channels}.rs
│   ├── http/handlers/         # resource handlers: index/show/store/update/destroy
│   ├── http/middleware/       # HandleInertiaRequests, Organization authorization
│   ├── models/                # #[model(table = "user")], factories, policies
│   ├── config/                # Rust config sections
│   ├── console/               # commands: worker, prune, rotate
│   ├── jobs/                  # build, rollback, backup, restore, scan
│   ├── events/ + listeners/
│   └── platform/              # domain service layer (state machine, quota, audit)
├── database/migrations/       # Rust migrations; old SQL kept in database/legacy/
├── resources/js/
│   ├── pages/                 # Inertia pages
│   ├── components/            # reused legacy components
│   └── shims/next/            # aliases for next/link, next/image, next/navigation
├── tests/                     # feature tests + scheduled job tests
└── .agents/skills/            # official framework skills, pinned versions
```

The Compose processes once it is done:

```
laravel-app        Inertia + /api/health + streams
laravel-worker     queue:work + scheduler
node-agent         still a separate process, written in Rust
ai-codex-runtime   still a separate process, written in Rust
postgres, caddy, minio, cloudflared
```

## 5. Phases

### Phase 0 — Spike and baseline (5–7 days)

Prove the parts most likely to fail before writing tens of thousands of lines.

- **Spike A — schema & auth:** a `laravel new --rust` application reads a copy of the
  production database through `#[model(table = "user")]`, bcrypt login, session
  cookie, Organization membership.
- **Spike B — Inertia + shims:** the login page and dashboard shell use the legacy
  components; aliases for `next/link`, `next/image`, `next/navigation` keep
  `features/admin` unedited.
- **Spike C — streams:** the Service NDJSON log and the AI Agent event stream run on
  Axum.
- **Spike D — Agent client:** a Rust client for `contracts/agent.openapi.yaml`
  (generated or hand-written) calls a fake Agent.
- **Spike E — encryption:** open the production `v1.*` ciphertext with Rust
  `aes-gcm`.
- **Migration baseline:** the old schema is marked as already applied; `laravel
  migrate` does not try to recreate the tables.

**Passes when:** all five spikes run against a copy of the production database. If A,
B, or E fails, stop and re-evaluate the target.

### Phase 1 — Foundation and auth (8–12 days)

- The `laravel/` skeleton, CI (`cargo fmt`, clippy, `cargo test`, `npm run check`,
  `npm run build`), pinned framework skills.
- Models for every existing table; Organization/Platform Admin policies; capability
  mapping for `use`/`manage`/`owner`.
- Complete auth: signup, signin, logout, password reset, email verification, session,
  CSRF, Google/GitHub OAuth. Passwords use Laravel bcrypt; no Better Auth hash
  verifier.
- Layout, color tokens, i18n, shell components, auth pages.
- `GET /api/health` stays `{status,database,migrations}`.

**Passes when:** signup → personal Organization → dashboard; bcrypt login; logout;
password reset; health check. The production database copy is already purged of
legacy users.

### Phase 2 — Domain and dashboard (20–28 days)

- Models + service layer: projects, services, deployments, volumes, environment
  variables, databases, storage, domains, backups, usage, members/invitations,
  abuse reports.
- Resource-oriented handlers; `Valid<T>` validation; policy authorization.
- Inertia pages for the whole dashboard; `useForm` forms; reused legacy components;
  `lib/*-client.ts` retired gradually.
- Quota, audit, suspension, custom domains, phpMyAdmin SSO.

**Passes when:** every dashboard flow runs without the old JSON endpoints, and the
parity scenarios for this domain are green.

### Phase 3 — Deploy pipeline and worker (15–20 days)

- The `node-agent` seam in Rust: named operations, timeouts, identical 404/409/502
  handling.
- Build, rollback, backup, restore, scan jobs; Deployment status stays
  `queued → building → deploying → running/failed/cancelled`.
- Scheduled tasks: email outbox, auto-deploy poll, usage snapshot, preview expiry,
  host metrics, retention, daily backup.
- The build log is written to `build_log` while the stream runs.
- The old `job` table is mapped to the Laravel queue; `/admin/runs` reads the same
  status.

**Passes when:** deploy, cancel, rollback, backup, restore, and auto-deploy pass
against a fake Agent; no Job is claimed by two workers.

### Phase 4 — Admin Console (12–16 days)

- Every `app/admin/**` page goes through Inertia, using `features/admin` unedited.
- Admin API: overview, metrics, telemetry, incidents, runs, workers, users,
  providers, usage, status, settings, findings, abuse reports.
- Screenshot parity per page.

**Passes when:** visual parity and every admin scenario pass.

### Phase 5 — AI Chat and AI Agent (12–18 days)

- AI Chat moves into the application: provider clients, transcript, usage, read-only
  tools, SSE. Provider credentials stay on the server only.
- AI Agent: sessions, worktrees, prompts, diffs, event streams; Codex execution stays
  in a separate process with no platform credentials.
- Remove the internal HMAC for chat; keep the HMAC for the Codex runtime.

**Passes when:** streaming chat, history, token budget, and agent sessions pass.

### Phase 6 — Node Agent in Rust (20–30 days, after cutover)

- Port `agent/` from Go: BuildKit builds, Docker runtime, Caddy admin, MinIO,
  database engines, backup/restore, scanner, host metrics.
- The HTTP contract does not change; the old tests become the behavior reference.
- The new Node Agent runs alongside in staging, then replaces the old one.

**Passes when:** every Agent test and the Docker/Caddy/MinIO smoke tests pass.

This phase is deliberately placed after cutover: its value is smallest (the Agent is
already Rust-friendly, stable, and tested) and its risk is largest (Docker socket,
BuildKit, Caddy, MinIO).

### Phase 7 — Cutover and cleanup (5–8 days)

1. Restore the production DB into staging; run every test + the manual smoke tests.
2. Prepare the `laravel-app` and `laravel-worker` images; the tunnel still points at
   Next.
3. Maintenance window: stop the old Control Plane + worker, run
   `purge-legacy-users.sql` (delete the Better Auth users and their tenants), run the
   additive migrations, start the new services, move the `console.*` origin, verify.
4. Rollback: restore the origin and start the old images; the schema stays compatible.
5. Delete the Next application, `worker/`, and unused dependencies; update
   `AGENTS.md`, `README.md`, CI, and the runbooks.

**Passes when:** health `200`, login, deploy, backup, and AI Chat run in production;
rollback has been tested once in staging.

## 6. Term mapping

| Now                     | Laravel for Rust                                 |
| ----------------------- | ------------------------------------------------ |
| `app/**/page.tsx`       | `src/http/handlers/**` + `resources/js/pages/**` |
| `app/api/**/route.ts`   | `src/routes/api.rs` + handler                    |
| `lib/platform/**`       | `src/platform/**` (service layer)                |
| `lib/*-client.ts`       | Inertia props / `useForm`                        |
| `components/**`         | `resources/js/components/**`                     |
| `features/admin/**`     | copied verbatim + `next/*` shims                 |
| `worker/index.mts`      | `#[job]` + `laravel queue:work` + schedule       |
| `scripts/migrate.mts`   | `laravel migrate` + the old schema baseline      |
| Better Auth             | built-in Laravel guard/session (bcrypt)          |
| `withOrg` / `withAdmin` | middleware + `#[policy]`                         |
| `React.cache()` session | Laravel request context/cache                    |

## 7. Risks

| Risk                                     | Impact                      | Mitigation                                                              |
| ---------------------------------------- | --------------------------- | ----------------------------------------------------------------------- |
| Beta 0.x framework                       | build breaks on upgrade     | pin the version + lockfile; upgrade only outside the migration          |
| Incompatible password hashes             | legacy users cannot log in  | legacy users deleted per the decision; every new account is bcrypt      |
| Encryption not byte-compatible           | old secrets unreadable      | test production ciphertext in Spike E                                   |
| `features/admin` forced to be edited     | violates ADR-0008           | `next/*` shims, the diff must be empty                                  |
| Two database writers                     | data corruption             | one writer, maintenance window                                          |
| Inertia forces rewriting 123 components  | Phase 2 balloons            | presentational components are reused; only the data wiring changes      |
| Porting the Go Agent                     | Docker/Caddy/MinIO risk     | a separate phase once production is stable                              |
| Scope creep                              | never finishes              | the scope is locked in Part 1                                           |

## 8. Estimate

One developer familiar with Rust, React, and Laravel:

| Up to                                | Working days |
| ------------------------------------ | ------------ |
| Cutover (Phases 0–5 + 7)             | 65–90        |
| Including the Rust Node Agent (Phase 6) | 85–120    |

These numbers exclude framework learning time and repeated cutovers. Phase 0 is a
gate: stopping there is cheaper than discovering it in Phase 3.

## 9. Ticket map (proposal)

| #   | Ticket                                      | Phase |
| --- | ------------------------------------------- | ----- |
| 01  | `laravel/` skeleton, CI, framework skills   | 0     |
| 02  | Schema + bcrypt auth spike                  | 0     |
| 03  | Inertia + `next/*` shim spike               | 0     |
| 04  | Stream + Agent client + encryption spike    | 0     |
| 05  | Migration baseline for the old schema       | 0     |
| 06  | Models, policies, capabilities              | 1     |
| 07  | Complete auth + OAuth, legacy user purge    | 1     |
| 08  | Layout, tokens, i18n, shell                 | 1     |
| 09  | Projects, Services, Deployments             | 2     |
| 10  | Databases, Storage, Domains, Backups        | 2     |
| 11  | Environment variables + encryption          | 2     |
| 12  | Members, invitations, settings, abuse       | 2     |
| 13  | Node Agent seam + build/rollback jobs       | 3     |
| 14  | Backup, restore, scan                       | 3     |
| 15  | Scheduled tasks + auto-deploy               | 3     |
| 16  | Admin Console + metrics                     | 4     |
| 17  | AI Chat                                     | 5     |
| 18  | AI Agent runtime                            | 5     |
| 19  | Rust Node Agent                             | 6     |
| 20  | Cutover, rollback, cleanup                  | 7     |

## 10. First step

Phase 0, tickets 01–02: create the Laravel for Rust application in `laravel/`, point
it at a copy of the production database, and prove that signup + bcrypt login +
session guard work. That is the only piece of evidence that decides whether the rest
of this plan is worth doing.
