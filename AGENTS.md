## Commands

Every application command runs from the repo root: the Control Plane crate (`Cargo.toml`, `src/`) and the npm toolchain live at the root.

- `cargo test` — every Control Plane feature test. Needs a running PostgreSQL; `DATABASE_URL` in `.env` is read by `src/testing.rs`, and `refresh_database` builds a copy of the database per test, then rolls back.
- `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` — the Rust gates. CI runs both.
- `npm run types:check` — TypeScript only; `npm run check` — frontend format + lint + typecheck (Vite Plus); `npm run build` — Vite assets into `public/build`.
- `cargo run -- migrate --force` — run migrations; `cargo run -- serve` / `worker` / `schedule:work` — runtime processes.
- Node Agent: from `agent-rs/`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
- Dev: `docker compose up -d postgres`, then `cp .env.example .env`, `npm ci`, `npm run dev` (server + queue + Vite). On the production server `.env` already holds real secrets — never overwrite it with `.env.example`.
- The framework API changes between versions. Before writing Laravel for Rust code, read `docs/agents/control-plane-app.md`, the `writing-laravel-rust-apps` skill in `.agents/skills/`, and the installed version's docs at `~/.cargo/registry/src/*/laravel-rust-0.1.4/docs/`. Do not guess from Laravel PHP.

## Deploy

Production runs as a Laravel for Rust stack (the Control Plane crate at the repo root plus `agent-rs/`) on this VPS, `https://console.nazxf.my.id`. Every change is deployed straight away so the user can verify it and move on to the next instruction:

```bash
# 1. Build the Vite assets and the release binary on the host.
npm ci
npm run build
cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/control-plane/*/out/control_plane | head -1)" control-plane

# 2. Small image: only the binary + assets + views + storage.
docker build -f Dockerfile.control-plane -t stealth-control-plane:local .

# 3. Start the stack (migrate, control-plane, worker, scheduler, agent, caddy, minio, cloudflared).
sg docker -c "docker compose -f docker-compose.production.yml up -d --build"
```

- `Dockerfile.control-plane` packages only the `control-plane` binary, `public`, `resources/views`, and `storage`; the binary is compiled on the host (same glibc as `ubuntu:24.04`). Do not copy the whole repo, because `/app/control-plane` must be a file.
- The `migrate` service runs once per `up` with `./control-plane migrate --force`; the `migrations` table is the marker. For a database that already has an older schema, make sure the `migrations` table holds one baseline row so the schema dump is not loaded again.
- The Rust Agent is built from `Dockerfile.agent-rs` into `stealth-agent-rs:local`; it is the only holder of the Docker socket and it programs Caddy.
- Compose loads a single `.env` at the repo root. That file holds framework defaults as well as production secrets, so never overwrite it with `.env.example` on the server.
- Verify a deploy: `GET /api/health` → `200 {"status":"ok","database":"ok","migrations":"ok"}`.
- Operational detail (tunnel, restart, provider credentials, disk housekeeping) is in `docs/deployment/vps.md`.

## Architecture

- `src/routes/` — `web.rs` (Inertia), `api.rs` (JSON + phpMyAdmin bridge), `channels.rs`. Thin handlers live in `src/http/handlers/`, domain logic in `src/platform/**`; do not put domain logic in a handler.
- `src/platform/node_agent.rs` is the only way the Control Plane reaches the Node Agent. Other modules call named operations, not verbs and paths.
- `agent-rs/` — the Node Agent in Rust: holder of `/var/run/docker.sock`, Caddy programmer through its admin API, Database/Bucket provisioner, scanner, and node metrics. Its HTTP contract is `contracts/agent.openapi.yaml`, mirrored by the models in `agent-rs/src/api/contract.rs`; change both together.
- The PostgreSQL schema is preserved: quoted camelCase tables (`"user"`, `"organization"`, `"member"`) are mapped through `#[db(rename = ...)]`; migrations are additive only. The baseline dump is `database/schema/postgres-schema.sql`, framework migrations are in `database/migrations/`.
- The worker (`./control-plane worker`) claims PostgreSQL `job` rows and calls the Agent; the scheduler (`./control-plane schedule:work`) runs the daily Backups, the email outbox, and pruning.
- AI Chat at `/admin/ai-chat` is served inside the Control Plane. The external Codex runtime is only active when `AI_AGENT_RUNTIME_URL` and `AI_AGENT_RUNTIME_SECRET` are set; without them the UI shows a notice instead of a broken chat.
- phpMyAdmin has no per-Database container: one `stealth-pma` for the node, and the console opens a signed SSO into `pma.<platform-domain>`.

## Conventions that are easy to break

- Do not add features to the old tree: `app/`, `lib/`, `worker/`, `agent/`, `assistant-agent/`, `features/`, and `components/` are gone from `main`. Finding them on another branch means it is an archive. `database/` now belongs to the Control Plane.
- Database migrations are additive and must not rename a column or table production already uses. A tenant Database's engine is locked at provisioning time.
- All new UI lives in `resources/js/pages/**` and `resources/js/components/**`, using Inertia v3 (`useForm`, `<Form>`, `router`) — not Next.js.
- UI copy and error messages are written in English; follow the wording already used on the surrounding screen. Do not mix languages within a single screen.
- Do not add credentials to code, tests, or env examples. Secret values only travel through env and are sealed with `ENV_ENCRYPTION_KEY`.
- The only process with the Docker socket is the Node Agent. The Control Plane must never call Docker directly.

## Styling

- Default: all UI styling goes through Tailwind utilities in JSX. Try a utility first, including arbitrary values (`text-[13px]`, `bg-[#0a0a0a]`, `[&>svg]:…`, `max-[480px]:…`), before writing CSS.
- `resources/css/app.css` is only for what cannot be a utility: `@theme` tokens, `@keyframes`, and global resets that really are unlayered. Do not add new CSS classes, new CSS files, new `@import`s, `@apply`, or new `!important`s.
- When a utility loses the cascade, fix the unlayered rule that wins (remove it or scope it) instead of copying its values into new CSS. Verify with `npm run build` and check the CSS chunk the build produces.
- Repeated patterns stay utilities; when something must be reused, export a class string from TS instead of creating a CSS class.

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Five default triage roles: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the repo root and ADRs under `docs/adr/`. See `docs/agents/domain.md`.

### AI SDK

- This repo does not use the `ai` package yet. Do not install it unless an AI feature is genuinely requested.
- The moment you touch AI (`generateText`, `streamText`, `useChat`, tool calling, embeddings, agents), load the `ai-sdk` skill first and verify each API against `node_modules/ai/docs/` + `node_modules/ai/src/`. Do not write from memory: APIs and model IDs change often between versions.
- Upgrade SDK 6 → 7 with the `migrate-ai-sdk-v6-to-v7` skill, not by guessing.

### ui-sdk

- Before using ui-sdk, follow the `ui-sdk` skill when installed, then read `node_modules/@ui-sdk/react/docs/llms.txt`.
- To build a new component, search `node_modules/@ui-sdk/react/docs/core.md` by heading, then read `rendering.md` in the same folder.
- The default styles are imported once in `resources/css/app.css` (`@ui-sdk/core/web.css` with `layer(components)`, after `tailwindcss`); do not import them again in `resources/js/app.tsx`.

## Behaviour guidelines

These four principles apply to every code change:

1. **Think before writing code.** State your assumptions, ask when something is ambiguous, call out the tradeoffs. Do not pick an interpretation silently.
2. **Simple first.** The minimum code that solves the problem. No abstraction for a single use, and no configuration nobody asked for.
3. **Surgical change.** Touch only what you need. Do not tidy the surrounding code or refactor what is not broken. Every changed line must trace back to the request.
4. **Goal-driven execution.** Turn the task into success criteria you can verify, then loop until they pass.

The full text is in `CLAUDE.md` and `.agents/skills/karpathy-guidelines/SKILL.md`; the Cursor rule is in `.cursor/rules/karpathy-guidelines.mdc` with `alwaysApply: true`.

## Pull Request

Whenever I ask you to create, write, or update a PR (including a PR description/body), you MUST use the `pr` skill. Follow its template: Summary, Evidence (before/after), and Merge Danger (Door + Blast Radius). Do not write a PR body in any other format.
