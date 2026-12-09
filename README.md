# Stealth Hosting

A single-node PaaS for deploying applications from a repository, with Databases and object storage, using an Organization as the tenant.

Production stack:

- **Control Plane** — Laravel for Rust 0.1.4 (Axum) with Inertia v3 + React 19 + TypeScript + Tailwind 4.
- **Node Agent** — the Rust crate in `agent-rs/`; the only process that holds the Docker socket, programs Caddy, and provisions Databases and Buckets.
- **Data** — PostgreSQL 16 for platform data, one PostgreSQL 16 server and one MySQL 8 server for tenant Databases, MinIO for S3 Buckets.
- **Edge** — Caddy inside the Compose network, reached through a Cloudflare Tunnel. No public ports.

The old Next.js/Go code is gone from `main`; its copy lives on the `archive/legacy-nextjs-tree` branch.

## Repository layout

```
src/, resources/, database/   Control Plane, worker, scheduler, and AI Chat
agent-rs/                     Node Agent in Rust
contracts/                    Agent HTTP contract (OpenAPI) used by both sides
docs/agents/                  Application conventions and agent documents
infra/caddy/                  Local and production Caddyfile
docker-compose.yml            Development stack (postgres, caddy, minio)
docker-compose.production.yml
Dockerfile.control-plane      Control Plane image (the binary is built on the host)
Dockerfile.agent-rs           Node Agent image
```

## Development

Prerequisites: Rust 1.100+, Node 22/24/26, Docker + Compose, PostgreSQL 16.

```bash
docker compose up -d postgres

cp .env.example .env
# set APP_KEY: cargo run -- key:generate
npm ci
npm run build
npm run dev            # server + queue worker + Vite
```

The `.env` at the repo root is the only environment file. On a dev machine it starts from `.env.example`; on the production server that file already holds real secrets, so never overwrite it.

`npm run dev` runs three processes: `cargo run` on port 8000, the `worker`, and Vite. To run them separately: `cargo run -- serve`, `cargo run -- worker`, `cargo run -- schedule:work`.

## Key commands

Every application command runs from the repo root:

| Command | Purpose |
| --- | --- |
| `cargo test` | All feature tests; needs `DATABASE_URL` pointing at a running PostgreSQL |
| `cargo fmt --check` | Rust formatting |
| `cargo clippy --all-targets -- -D warnings` | Rust lint |
| `npm run types:check` | TypeScript |
| `npm run check` | Frontend format + lint + typecheck |
| `npm run build` | Vite assets into `public/build` |
| `cargo run -- migrate --force` | Database migrations |

Node Agent:

```bash
cd agent-rs
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

## Deploy

Production runs as a Compose stack on one VPS. The Control Plane binary is built on the host (same glibc as `ubuntu:24.04`), and the image packages only the binary, assets, views, and storage. The full steps are in [`docs/deployment/vps.md`](docs/deployment/vps.md); in short:

```bash
npm ci && npm run build && cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/control-plane/*/out/control_plane | head -1)" control-plane
docker build -f Dockerfile.control-plane -t stealth-control-plane:local .
docker compose -f docker-compose.production.yml up -d --build
```

Verify: `GET /api/health` → `200 {"status":"ok","database":"ok","migrations":"ok"}`.

## Documentation

- [`AGENTS.md`](AGENTS.md) — working conventions for agents and contributors.
- [`GLOSSARY.md`](GLOSSARY.md) — domain vocabulary.
- [`docs/adr/`](docs/adr/) — architecture decisions.
- [`docs/deployment/vps.md`](docs/deployment/vps.md) — production runbook.
- [`docs/development/testing.md`](docs/development/testing.md) — how to run the tests.
- [`docs/agents/control-plane-app.md`](docs/agents/control-plane-app.md) — conventions specific to the Laravel for Rust app.
