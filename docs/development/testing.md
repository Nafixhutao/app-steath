# Testing

## Prasyarat

- Rust 1.100+ (toolchain stabil saat ini) dan `cargo`
- Node 22.18+, 24.11+, atau 26
- Docker dan Docker Compose (untuk PostgreSQL lokal)
- PostgreSQL 16

## Menjalankan

```bash
docker compose up -d postgres
cd control-plane
cp .env.example .env      # sekali saja
cargo test
```

`DATABASE_URL` dari `.env` dipakai oleh `src/testing.rs`. `refresh_database`
membuat salinan database terisolasi per tes dan me-rollback perubahan, jadi tes
boleh menulis data tanpa saling mengganggu. Untuk menunjuk database uji lain,
ubah `DATABASE_URL` di `.env.testing` atau `.env`.

Jalankan satu berkas atau satu nama tes:

```bash
cargo test --test deployments
cargo test suspends_and_restores_one_service
```

Gerbang frontend:

```bash
npm run types:check     # tsc --noEmit
npm run check           # format + lint + typecheck (Vite Plus)
npm run check:fix       # perbaiki otomatis
npm run build           # aset produksi
```

Node Agent:

```bash
cd agent-rs
cargo test
```

Tes Agent memakai `Executor` palsu, jadi tidak memerlukan Docker. Uji integrasi
runtime yang memakai engine sungguhan hanya berjalan bila daemon Docker tersedia.

## Lint dan format

```bash
cd control-plane && cargo fmt --check && cargo clippy --all-targets -- -D warnings
cd agent-rs && cargo fmt --check && cargo clippy --all-targets -- -D warnings
```

## CI

`.github/workflows/ci.yml` menjalankan dua job:

- **Control Plane** — `cargo fmt --check`, `cargo clippy`, `cargo test`, lalu
  `npm ci`, `npm run types:check`, `npm run check`, `npm run build` di akar repo.
- **Node Agent** — `cargo fmt --check`, `cargo clippy`, `cargo test` di `agent-rs/`.

Tidak ada langkah Go atau Next.js; pohon lama sudah dihapus dari `main`.
