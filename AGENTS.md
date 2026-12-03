<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Perintah

- `npm run ci` — gerbang CI yang sebenarnya: `next typegen` → `typecheck` → `format:check` → `test:all`. Pakai ini sebelum push; `npm run lint`, `npm run build`, dan `go vet` dijalankan CI sebagai langkah terpisah, jadi jalankan sendiri juga.
- `npm test` — Vitest untuk `tests/**` dan `worker/**`, serial (`fileParallelism: false`). Butuh PostgreSQL hidup; `tests/helpers/database.ts` membuat database `stealth_hosting_test` sendiri (override lewat `TEST_DATABASE_URL`). Redis hanya dipakai `tests/platform/redis.test.ts`.
- `npm run test:go` — tes Node Agent; memakai engine Docker sungguhan sehingga `docker version` harus berhasil. Tes build melewati dirinya sendiri bila Docker mati.
- `npm run test:assistant` — `cargo test --locked --all-targets` untuk crate `assistant-agent/`; butuh `cargo` lokal. CI memasang toolchain Rust sendiri dan `npm run ci` tidak menjalankannya.
- `npm run contract:generate` setelah mengubah `contracts/agent.openapi.yaml`. Keluarannya `contracts/generated/agent.d.ts` dan `agent/internal/api/generated.gen.go`; jangan diedit tangan, dan commit hasil generate (CI gagal pada drift).
- Dev: `docker compose up -d postgres`, `npm run db:migrate`, lalu `npm run dev`. Proses terpisah: `npm run worker` dan `npm run agent:run`, keduanya butuh `AGENT_TOKEN`.
- Node di image produksi `node:24-bookworm-slim` walau CI memakai Node 26 — jangan pakai API yang hanya ada di 26.

## Deploy

Produksi sekarang menjalankan stack Laravel for Rust (`laravel/` + `agent-rs/`). Setiap perubahan langsung di-deploy ke produksi (VPS ini, `https://console.nazxf.my.id`) supaya user bisa memverifikasi dan melanjutkan instruksi berikutnya:

```bash
# 1. Build the Vite assets and the release binary on the host.
cd laravel
npm ci
npm run build
cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/laravel/*/out/laravel | head -1)" laravel
cd ..

# 2. Bangun image kecil yang hanya memaketkan binary + asset.
docker build -f Dockerfile.laravel -t stealth-laravel:local .

# 3. Jalankan stack (migrate, control-plane, worker, scheduler, agent, caddy, minio, cloudflared).
sg docker -c "docker compose -f docker-compose.production.yml up -d --build"
```

- `Dockerfile.laravel` hanya memaketkan `laravel/laravel`, `public`, `resources/views`, dan `storage`; binary dikompilasi di host (glibc sama dengan `ubuntu:24.04`). Jangan menyalin seluruh direktori `laravel/` karena `/app/laravel` harus berupa file.
- Service `migrate` jalan sekali tiap `up` dengan `./laravel migrate --force`; tabel `migrations` adalah penanda. Untuk database yang sudah punya schema lama, pastikan tabel `migrations` berisi satu baris baseline agar schema dump tidak dimuat ulang.
- Agent Rust dibangun dari `Dockerfile.agent-rs` menjadi `stealth-agent-rs:local`; ia satu-satunya pemegang Docker socket dan memprogram Caddy.
- Verifikasi hasil deploy: `GET /api/health` → `200 {"status":"ok","database":"ok","migrations":"ok"}`.
- Detail operasional (tunnel, restart, kredensial OAuth provider) ada di `docs/deployment/vps.md`.

## Arsitektur

- `app/` route Next.js App Router; `app/api/**` adalah Control Plane API. `components/` untuk UI bersama, `lib/*-client.ts` untuk pemanggilan API dari klien.
- `lib/platform/**` adalah service layer server: repository PostgreSQL, state machine Deployment, backup, kuota, audit. Jangan taruh logika domain di route handler.
- `worker/` proses worker: klaim Build Job (`FOR UPDATE SKIP LOCKED`, satu per node) lalu memanggil Node Agent. Efek samping runtime Docker hanya boleh lewat Agent.
- `agent/` module Go `stealth/agent` — satu-satunya proses yang memegang `/var/run/docker.sock`; ia juga memprogram Caddy lewat admin API dan join network tiap Project. Kontrak HTTP-nya `contracts/agent.openapi.yaml`.
- `assistant-agent/` crate Rust untuk AI Chat (`/admin/ai-chat`), dijalankan sebagai service Compose `ai-chat`. Ia memegang kredensial provider, loop model, penyimpanan percakapan dan penghitung pemakaian, baris provider beserta kunci tersegelnya, serta eksekusi seluruh tool read-only langsung ke PostgreSQL (`assistant-agent/src/local_tools.rs`). Control Plane hanya memegang sesi admin dan meneruskan operasi penyimpanan lewat endpoint `/internal` bertanda tangan HMAC; endpoint `app/api/internal/assistant/tool` tetap ada sebagai fallback tool. Konteks per model dibaca dari `/v1/models` provider, bukan di-hardcode.
- `database/migrations/` bernomor berurutan dan dijalankan `scripts/migrate.mts`; `scripts/generate-auth-schema.mts` hanya mencetak SQL Better Auth, bukan sumber migrasi.

### Produksi (setelah migrasi)

- `laravel/` adalah Control Plane, worker, scheduler, dan AI Chat. Service layer domain ada di `laravel/src/platform/**`; handler hanya memanggilnya.
- `agent-rs/` adalah Node Agent Rust (`stealth/agent` versi baru). Ia memegang Docker socket, memprogram Caddy, dan memprovision database/bucket. Kontrak HTTP tetap `contracts/agent.openapi.yaml`.
- Schema PostgreSQL dipertahankan: tabel camelCase ber-quote (`"user"`, `"organization"`, `"member"`) dipetakan lewat `#[model(table = ...)]`; migrasi Rust hanya aditif.
- Worker Rust (`./laravel worker`) mengklaim `job` PostgreSQL dan memanggil Agent; scheduler (`./laravel schedule:work`) menjalankan backup harian, email outbox, dan prune.
- Direktori `app/`, `worker/`, `lib/`, `agent/`, `assistant-agent/`, dan `agent-runtime/` adalah kode Next.js/Go lama yang sudah tidak dilayani produksi. Jangan menambah fitur di sana.

## Konvensi yang mudah dilanggar

- `features/admin/**` adalah salinan stealth-forge: jangan ubah perilaku, markup, atau token; satu-satunya perubahan lokal yang diizinkan adalah format Prettier (ADR-0008). Adaptasi hanya di `app/admin/**` lewat import, `className`, atau komposisi; perbedaan yang tak bisa diselesaikan dari call site adalah keputusan produk baru.
- Override palet halaman auth ada di blok akhir `app/globals.css` dan seluruhnya di-scope `.auth-page`; console user dan panel admin tidak boleh ikut berubah. Token dan komentar di blok itu merujuk design system Cloudflare, bukan nilai acak.
- `features/admin` dan console memakai token warnanya sendiri; jangan menaikkan selector auth ke level global.

## Styling

- Default: semua styling UI lewat utility Tailwind di JSX. Coba utility dulu, termasuk arbitrary value (`text-[13px]`, `bg-[#0a0a0a]`, `[&>svg]:…`, `max-[480px]:…`) sebelum menulis CSS.
- `app/globals.css` hanya untuk yang tidak mungkin jadi utility: token `@theme`, `@keyframes`, selector elemen/reset global yang memang unlayered, dan plumbing `features/admin`/`[data-admin]`. Jangan tambah class CSS baru, file CSS baru, `@import` baru, `@apply`, atau `!important` baru.
- Kalau utility kalah cascade, perbaiki rule unlayered yang menang (hapus atau scope), bukan menyalin nilainya ke CSS baru. Verifikasi dengan `npm run build` dan cek chunk CSS hasil build.
- Pola berulang tetap utility; bila perlu dipakai ulang, ekspor string class dari TS (contoh `authSubmitClass` di `components/auth-form.tsx`), bukan membuat class CSS.

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Five default triage roles: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the repo root and ADRs under `docs/adr/`. See `docs/agents/domain.md`.

### AI SDK

- Repo ini belum memakai paket `ai`. Jangan pasang kecuali ada fitur AI yang benar-benar diminta.
- Begitu menyentuh AI (`generateText`, `streamText`, `useChat`, tool calling, embedding, agent), muat skill `ai-sdk` lebih dulu dan verifikasi tiap API ke `node_modules/ai/docs/` + `node_modules/ai/src/`. Jangan menulis dari ingatan: API dan model ID sering berubah antar versi.
- Upgrade SDK 6 → 7 pakai skill `migrate-ai-sdk-v6-to-v7`, bukan tebakan.

## Pedoman perilaku

Empat prinsip ini berlaku untuk semua perubahan kode:

1. **Pikirkan sebelum menulis kode.** Nyatakan asumsi, tanyakan kalau ambigu, sebutkan tradeoff. Jangan memilih tafsir secara diam-diam.
2. **Sederhana dulu.** Kode minimum yang menyelesaikan masalah. Tidak ada abstraksi untuk satu pemakaian atau konfigurasi yang tidak diminta.
3. **Perubahan bedah.** Sentuh hanya yang perlu. Jangan merapikan kode di sekitar atau merefaktor yang tidak rusak. Setiap baris perubahan harus bisa dilacak ke permintaan.
4. **Eksekusi berbasis tujuan.** Ubah tugas jadi kriteria sukses yang bisa diverifikasi, lalu loop sampai lulus.

Teks lengkap ada di `CLAUDE.md` dan `.agents/skills/karpathy-guidelines/SKILL.md`; aturan Cursor ada di `.cursor/rules/karpathy-guidelines.mdc` dengan `alwaysApply: true`.

## Pull Request

Setiap kali saya meminta membuat, menulis, atau memperbarui PR (termasuk deskripsi/body PR), WAJIB gunakan skill `pr`. Ikuti template-nya: Summary, Evidence (before/after), dan Merge Danger (Door + Blast Radius). Jangan menulis body PR dengan format lain.
