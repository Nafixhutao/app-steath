# Control Plane

Aplikasi Laravel for Rust 0.1.4 (Axum) dengan Inertia v3 + React 19 + TypeScript + Tailwind 4. Ini adalah Control Plane Stealth Hosting: dashboard, API, autentikasi, worker, scheduler, dan AI Chat.

## Menjalankan

```bash
docker compose up -d postgres   # dari root repo
cp .env.example .env
npm ci
npm run build
npm run dev
```

`npm run dev` menjalankan server (port 8000), `queue:work`, dan Vite. Perintah terpisah: `cargo run -- serve`, `cargo run -- worker`, `cargo run -- schedule:work`.

## Layout

- `src/app.rs` — konfigurasi aplikasi, migrasi, auth, routing, middleware.
- `src/routes/` — `web.rs` (Inertia), `api.rs` (JSON + bridge phpMyAdmin), `channels.rs`.
- `src/http/handlers/` — handler per resource; logika domain ada di `src/platform/**`.
- `src/models/` — model beserta factory dan policy.
- `src/console/` — perintah CLI dan jadwal.
- `database/migrations/` — migrasi framework (aditif).
- `database/schema/postgres-schema.sql` — dump baseline skema produksi.
- `resources/js/pages/` — halaman Inertia React.
- `tests/` — feature test per resource.

## Perintah

| Perintah | Fungsi |
| --- | --- |
| `cargo test` | Feature test (butuh PostgreSQL) |
| `cargo fmt --check` | Format Rust |
| `cargo clippy --all-targets -- -D warnings` | Lint Rust |
| `cargo run -- migrate --force` | Migrasi |
| `npm run types:check` | TypeScript |
| `npm run check` / `check:fix` | Format + lint + typecheck frontend |
| `npm run build` / `build:ssr` | Aset Vite |

Kontrak HTTP dengan Node Agent ada di `../contracts/agent.openapi.yaml`. Runbook produksi ada di `../docs/deployment/vps.md`; konvensi repo di `../AGENTS.md` dan `AGENTS.md`.
