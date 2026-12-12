# Testing

## Prerequisites

- Rust 1.100+ (the current stable toolchain) and `cargo`
- Node 22.18+, 24.11+, or 26
- Docker and Docker Compose (for the local PostgreSQL)
- PostgreSQL 16

## Running

```bash
docker compose up -d postgres
cp .env.example .env      # once
cargo test
```

The `DATABASE_URL` from `.env` is used by `src/testing.rs`. `refresh_database` makes an isolated copy of the database per test and rolls back the changes, so tests may write data without disturbing each other. To point at a different test database, change `DATABASE_URL` in `.env.testing` or `.env`.

Run one file or one test name:

```bash
cargo test --test deployments
cargo test suspends_and_restores_one_service
```

Frontend gates:

```bash
npm run types:check     # tsc --noEmit
npm run check           # format + lint + typecheck (Vite Plus)
npm run check:fix       # fix automatically
npm run build           # production assets
```

Node Agent:

```bash
cd agent-rs
cargo test
```

The Agent tests use a fake `Executor`, so they need no Docker. Runtime integration tests that use a real engine only run when the Docker daemon is available.

## Lint and format

```bash
cargo fmt --check && cargo clippy --all-targets -- -D warnings
cd agent-rs && cargo fmt --check && cargo clippy --all-targets -- -D warnings
```

## CI

`.github/workflows/ci.yml` runs two jobs:

- **Control Plane** — `cargo fmt --check`, `cargo clippy`, `cargo test`, then `npm ci`, `npm run types:check`, `npm run check`, `npm run build` at the repo root.
- **Node Agent** — `cargo fmt --check`, `cargo clippy`, `cargo test` in `agent-rs/`.

There is no Go or Next.js step; the old tree is removed from `main`.
