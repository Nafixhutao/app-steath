# Stealth Hosting

Platform PaaS single-node untuk men-deploy aplikasi dari repository dan menyediakan database serta object storage, dengan Organization sebagai tenant.

Stack produksi:

- **Control Plane** — Laravel for Rust 0.1.4 (Axum) dengan Inertia v3 + React 19 + TypeScript + Tailwind 4.
- **Node Agent** — crate Rust `agent-rs/`; satu-satunya proses yang memegang Docker socket, memprogram Caddy, dan memprovision database/bucket.
- **Data** — PostgreSQL 16 untuk data platform, satu server PostgreSQL 16 dan satu server MySQL 8 untuk Database tenant, MinIO untuk Bucket S3.
- **Edge** — Caddy di dalam jaringan Compose, dijangkau lewat Cloudflare Tunnel. Tidak ada port publik.

Kode lama Next.js/Go sudah tidak ada di `main`; salinannya disimpan di branch `archive/legacy-nextjs-tree`.

## Struktur repository

```
laravel/                 Control Plane, worker, scheduler, dan AI Chat
agent-rs/                Node Agent Rust
contracts/               Kontrak HTTP Agent (OpenAPI) yang dipakai kedua sisi
infra/caddy/             Caddyfile lokal dan produksi
docs/                    ADR, runbook deploy, panduan testing, diagram
docker-compose.yml       Stack development (postgres, caddy, minio)
docker-compose.production.yml
Dockerfile.laravel       Image Control Plane (binary dibangun di host)
Dockerfile.agent-rs      Image Node Agent
```

## Development

Prasyarat: Rust 1.100+, Node 22/24/26, Docker + Compose, PostgreSQL 16.

```bash
docker compose up -d postgres

cd laravel
cp .env.example .env
# isi APP_KEY: ./laravel key:generate  (atau `cargo run -- key:generate`)
npm ci
npm run build
npm run dev            # server + queue worker + Vite
```

`npm run dev` menjalankan tiga proses: `cargo run` di port 8000, `queue:work`, dan Vite. Untuk menjalankan terpisah: `cargo run -- serve`, `cargo run -- worker`, `cargo run -- schedule:work`.

## Perintah penting

Semua perintah aplikasi dijalankan dari `laravel/`:

| Perintah | Fungsi |
| --- | --- |
| `cargo test` | Seluruh feature test; butuh `DATABASE_URL` ke PostgreSQL yang hidup |
| `cargo fmt --check` | Format Rust |
| `cargo clippy --all-targets -- -D warnings` | Lint Rust |
| `npm run types:check` | TypeScript |
| `npm run check` | Format + lint + typecheck frontend |
| `npm run build` | Aset Vite ke `laravel/public/build` |
| `cargo run -- migrate --force` | Migrasi database |

Node Agent:

```bash
cd agent-rs
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

## Deploy

Produksi berjalan sebagai stack Compose di satu VPS. Binary Control Plane dibangun di host (glibc sama dengan `ubuntu:24.04`), lalu image hanya memaketkan binary, aset, view, dan storage. Langkah lengkap ada di [`docs/deployment/vps.md`](docs/deployment/vps.md); ringkasnya:

```bash
cd laravel && npm ci && npm run build && cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/laravel/*/out/laravel | head -1)" laravel
cd ..
docker build -f Dockerfile.laravel -t stealth-laravel:local .
docker compose -f docker-compose.production.yml up -d --build
```

Verifikasi: `GET /api/health` → `200 {"status":"ok","database":"ok","migrations":"ok"}`.

## Dokumentasi

- [`AGENTS.md`](AGENTS.md) — konvensi kerja untuk agen dan kontributor.
- [`GLOSSARY.md`](GLOSSARY.md) — kosakata domain.
- [`docs/adr/`](docs/adr/) — keputusan arsitektur.
- [`docs/deployment/vps.md`](docs/deployment/vps.md) — runbook produksi.
- [`docs/development/testing.md`](docs/development/testing.md) — cara menjalankan tes.
- [`laravel/AGENTS.md`](laravel/AGENTS.md) — konvensi khusus aplikasi Laravel for Rust.
