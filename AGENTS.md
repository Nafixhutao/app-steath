## Perintah

Semua perintah aplikasi dijalankan dari akar repo: crate Control Plane (`Cargo.toml`, `src/`) dan toolchain npm ada di akar.

- `cargo test` — seluruh feature test Control Plane. Butuh PostgreSQL hidup; `DATABASE_URL` di `.env` dibaca oleh `src/testing.rs`, dan `refresh_database` membuat database salinan per tes lalu rollback.
- `cargo fmt --check` dan `cargo clippy --all-targets -- -D warnings` — gerbang Rust. CI menjalankan keduanya.
- `npm run types:check` — TypeScript saja; `npm run check` — format + lint + typecheck frontend (Vite Plus); `npm run build` — aset Vite ke `public/build`.
- `cargo run -- migrate --force` — jalankan migrasi; `cargo run -- serve` / `worker` / `schedule:work` — proses runtime.
- Node Agent: dari `agent-rs/`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
- Dev: `docker compose up -d postgres`, lalu `cp .env.example .env`, `npm ci`, `npm run dev` (server + queue + Vite). Di server produksi `.env` sudah berisi rahasia nyata — jangan pernah menimpanya dengan `.env.example`.
- Framework API berubah antar versi. Sebelum menulis kode Laravel for Rust, baca `docs/agents/control-plane-app.md`, skill `writing-laravel-rust-apps` di `.agents/skills/`, dan dokumen versi terpasang di `~/.cargo/registry/src/*/laravel-rust-0.1.4/docs/`. Jangan menebak dari Laravel PHP.

## Deploy

Produksi berjalan sebagai stack Laravel for Rust (crate Control Plane di akar repo + `agent-rs/`) di VPS ini, `https://console.nazxf.my.id`. Setiap perubahan langsung di-deploy supaya user bisa memverifikasi dan melanjutkan instruksi berikutnya:

```bash
# 1. Build aset Vite dan binary release di host.
npm ci
npm run build
cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/control-plane/*/out/control_plane | head -1)" control-plane

# 2. Image kecil: hanya binary + aset + view + storage.
docker build -f Dockerfile.control-plane -t stealth-control-plane:local .

# 3. Jalankan stack (migrate, control-plane, worker, scheduler, agent, caddy, minio, cloudflared).
sg docker -c "docker compose -f docker-compose.production.yml up -d --build"
```

- `Dockerfile.control-plane` hanya memaketkan binary `control-plane`, `public`, `resources/views`, dan `storage`; binary dikompilasi di host (glibc sama dengan `ubuntu:24.04`). Jangan menyalin seluruh repo karena `/app/control-plane` harus berupa file.
- Service `migrate` jalan sekali tiap `up` dengan `./control-plane migrate --force`; tabel `migrations` adalah penanda. Untuk database yang sudah punya schema lama, pastikan tabel `migrations` berisi satu baris baseline agar schema dump tidak dimuat ulang.
- Agent Rust dibangun dari `Dockerfile.agent-rs` menjadi `stealth-agent-rs:local`; ia satu-satunya pemegang Docker socket dan memprogram Caddy.
- Compose memuat satu `.env` di akar repo. Berkas itu memuat default framework sekaligus rahasia produksi, jadi jangan menimpanya dengan `.env.example` di server.
- Verifikasi hasil deploy: `GET /api/health` → `200 {"status":"ok","database":"ok","migrations":"ok"}`.
- Detail operasional (tunnel, restart, kredensial provider, perawatan disk) ada di `docs/deployment/vps.md`.

## Arsitektur

- `src/routes/` — `web.rs` (Inertia), `api.rs` (JSON + bridge phpMyAdmin), `channels.rs`. Handler tipis di `src/http/handlers/`, logika domain di `src/platform/**`; jangan menaruh logika domain di handler.
- `src/platform/node_agent.rs` adalah satu-satunya jalan Control Plane mencapai Node Agent. Modul lain memanggil operasi bernama, bukan verb dan path.
- `agent-rs/` — Node Agent Rust: pemegang `/var/run/docker.sock`, pemrogram Caddy lewat admin API, provisioner database/bucket, scanner, dan metrik node. Kontrak HTTP-nya `contracts/agent.openapi.yaml`, dicerminkan oleh model di `agent-rs/src/api/contract.rs`; ubah keduanya bersamaan.
- Skema PostgreSQL dipertahankan: tabel camelCase ber-quote (`"user"`, `"organization"`, `"member"`) dipetakan lewat `#[db(rename = ...)]`; migrasi hanya aditif. Dump baseline ada di `database/schema/postgres-schema.sql`, migrasi framework di `database/migrations/`.
- Worker (`./control-plane worker`) mengklaim `job` PostgreSQL dan memanggil Agent; scheduler (`./control-plane schedule:work`) menjalankan backup harian, email outbox, dan prune.
- AI Chat di `/admin/ai-chat` dilayani di dalam Control Plane. Runtime Codex eksternal hanya aktif bila `AI_AGENT_RUNTIME_URL` dan `AI_AGENT_RUNTIME_SECRET` diisi; tanpa itu UI menampilkan notice, bukan chat rusak.
- phpMyAdmin tidak punya container per Database: satu `stealth-pma` untuk node, dan konsol membuka SSO bertanda tangan ke `pma.<platform-domain>`.

## Konvensi yang mudah dilanggar

- Jangan menambah fitur di pohon lama: `app/`, `lib/`, `worker/`, `agent/`, `assistant-agent/`, `features/`, `components/` sudah dihapus dari `main`. Kalau menemukannya di branch lain, itu arsip. `database/` sekarang milik Control Plane.
- Migrasi database bersifat aditif dan tidak boleh mengubah nama kolom/tabel yang sudah dipakai produksi. Engine Database tenant terkunci saat provisioning.
- Semua UI baru hidup di `resources/js/pages/**` dan `resources/js/components/**`, memakai Inertia v3 (`useForm`, `<Form>`, `router`) — bukan Next.js.
- Bahasa UI dan pesan error memakai Bahasa Indonesia yang sudah ada di halaman sekitarnya; jangan mencampur bahasa dalam satu layar.
- Jangan menambahkan kredensial ke kode, tes, atau contoh env. Nilai rahasia hanya lewat env dan disegel dengan `ENV_ENCRYPTION_KEY`.
- Satu-satunya proses dengan Docker socket adalah Node Agent. Control Plane tidak boleh memanggil Docker langsung.

## Styling

- Default: semua styling UI lewat utility Tailwind di JSX. Coba utility dulu, termasuk arbitrary value (`text-[13px]`, `bg-[#0a0a0a]`, `[&>svg]:…`, `max-[480px]:…`) sebelum menulis CSS.
- `resources/css/app.css` hanya untuk yang tidak mungkin jadi utility: token `@theme`, `@keyframes`, dan reset global yang memang unlayered. Jangan tambah class CSS baru, file CSS baru, `@import` baru, `@apply`, atau `!important` baru.
- Kalau utility kalah cascade, perbaiki rule unlayered yang menang (hapus atau scope), bukan menyalin nilainya ke CSS baru. Verifikasi dengan `npm run build` dan cek chunk CSS hasil build.
- Pola berulang tetap utility; bila perlu dipakai ulang, ekspor string class dari TS, bukan membuat class CSS.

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

### ui-sdk

- Sebelum memakai ui-sdk, ikuti skill `ui-sdk` bila terpasang, lalu baca `node_modules/@ui-sdk/react/docs/llms.txt`.
- Untuk membuat komponen baru, cari `node_modules/@ui-sdk/react/docs/core.md` per heading, lalu baca `rendering.md` di folder yang sama.
- Styles default diimpor sekali di `resources/css/app.css` (`@ui-sdk/core/web.css` dengan `layer(components)`, setelah `tailwindcss`); jangan impor ulang di `resources/js/app.tsx`.

## Pedoman perilaku

Empat prinsip ini berlaku untuk semua perubahan kode:

1. **Pikirkan sebelum menulis kode.** Nyatakan asumsi, tanyakan kalau ambigu, sebutkan tradeoff. Jangan memilih tafsir secara diam-diam.
2. **Sederhana dulu.** Kode minimum yang menyelesaikan masalah. Tidak ada abstraksi untuk satu pemakaian atau konfigurasi yang tidak diminta.
3. **Perubahan bedah.** Sentuh hanya yang perlu. Jangan merapikan kode di sekitar atau merefaktor yang tidak rusak. Setiap baris perubahan harus bisa dilacak ke permintaan.
4. **Eksekusi berbasis tujuan.** Ubah tugas jadi kriteria sukses yang bisa diverifikasi, lalu loop sampai lulus.

Teks lengkap ada di `CLAUDE.md` dan `.agents/skills/karpathy-guidelines/SKILL.md`; aturan Cursor ada di `.cursor/rules/karpathy-guidelines.mdc` dengan `alwaysApply: true`.

## Pull Request

Setiap kali saya meminta membuat, menulis, atau memperbarui PR (termasuk deskripsi/body PR), WAJIB gunakan skill `pr`. Ikuti template-nya: Summary, Evidence (before/after), dan Merge Danger (Door + Blast Radius). Jangan menulis body PR dengan format lain.
