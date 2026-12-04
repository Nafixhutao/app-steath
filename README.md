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
src/, resources/, database/   Control Plane, worker, scheduler, dan AI Chat
agent-rs/                     Node Agent Rust
contracts/                    Kontrak HTTP Agent (OpenAPI) yang dipakai kedua sisi
docs/agents/                  Konvensi aplikasi dan dokumen agen
infra/caddy/                  Caddyfile lokal dan produksi
docker-compose.yml            Stack development (postgres, caddy, minio)
docker-compose.production.yml
Dockerfile.control-plane      Image Control Plane (binary dibangun di host)
Dockerfile.agent-rs           Image Node Agent
```

## Development

Prasyarat: Rust 1.100+, Node 22/24/26, Docker + Compose, PostgreSQL 16.

```bash
docker compose up -d postgres

cp .env.example .env
# isi APP_KEY: cargo run -- key:generate
npm ci
npm run build
npm run dev            # server + queue worker + Vite
```

`.env` di akar repo adalah satu-satunya berkas environment. Di mesin dev isinya berasal dari `.env.example`; di server produksi berkas itu sudah berisi rahasia nyata, jadi jangan ditimpa.

`npm run dev` menjalankan tiga proses: `cargo run` di port 8000, `queue:work`, dan Vite. Untuk menjalankan terpisah: `cargo run -- serve`, `cargo run -- worker`, `cargo run -- schedule:work`.

## Perintah penting

Semua perintah aplikasi dijalankan dari akar repo:

| Perintah | Fungsi |
| --- | --- |
| `cargo test` | Seluruh feature test; butuh `DATABASE_URL` ke PostgreSQL yang hidup |
| `cargo fmt --check` | Format Rust |
| `cargo clippy --all-targets -- -D warnings` | Lint Rust |
| `npm run types:check` | TypeScript |
| `npm run check` | Format + lint + typecheck frontend |
| `npm run build` | Aset Vite ke `public/build` |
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
npm ci && npm run build && cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/control-plane/*/out/control_plane | head -1)" control-plane
docker build -f Dockerfile.control-plane -t stealth-control-plane:local .
docker compose -f docker-compose.production.yml up -d --build
```

Verifikasi: `GET /api/health` → `200 {"status":"ok","database":"ok","migrations":"ok"}`.

## Dokumentasi

- [`AGENTS.md`](AGENTS.md) — konvensi kerja untuk agen dan kontributor.
- [`GLOSSARY.md`](GLOSSARY.md) — kosakata domain.
- [`docs/adr/`](docs/adr/) — keputusan arsitektur.
- [`docs/deployment/vps.md`](docs/deployment/vps.md) — runbook produksi.
- [`docs/development/testing.md`](docs/development/testing.md) — cara menjalankan tes.
- [`docs/agents/control-plane-app.md`](docs/agents/control-plane-app.md) — konvensi khusus aplikasi Laravel for Rust.
