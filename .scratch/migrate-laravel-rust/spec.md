# Migrasi Stealth ke Laravel for Rust

Status: Fase 0 selesai, Fase 1 berjalan — auth Laravel murni (bcrypt)
Tanggal: 2026-12-03
Target: https://github.com/laravel/rust (Laravel for Rust, beta 0.x)

## 0. Keputusan yang sudah diambil

| Pertanyaan  | Jawaban                                                                                 |
| ----------- | --------------------------------------------------------------------------------------- |
| Framework   | **Laravel for Rust** (Axum + Inertia + React), bukan Laravel PHP                        |
| Cakupan     | **Semua komponen**                                                                      |
| Arah teknis | **Ikuti alur Laravel for Rust**: Inertia, model, migration, queue, auth, testing bawaan |
| Lokasi kode | **`laravel/` di repo ini**                                                              |
| Cutover     | Diserahkan ke alur framework; rencana memakai satu maintenance window                   |
| User lama   | **Dihapus**; auth memakai guard Laravel murni (bcrypt), tanpa verifier hash Better Auth |

## 1. Arti "semuanya"

Seluruh kode yang hari ini berjalan sebagai Control Plane, worker, dan dua service
Rust pendukung dipindahkan ke satu basis kode `laravel/`:

| Sekarang                      | LOC         | Target                                                               |
| ----------------------------- | ----------- | -------------------------------------------------------------------- |
| `app/`, `components/`, `lib/` | ~49.700 TS  | Halaman Inertia + handler Rust + model                               |
| `worker/`                     | ~700 TS     | `laravel queue:work` + scheduled tasks                               |
| `assistant-agent/`            | ~5.900 Rust | Modul AI Chat di dalam aplikasi (queue + SSE)                        |
| `agent-runtime/`              | ~2.700 Rust | Modul AI Agent di dalam aplikasi, kecuali eksekusi Codex             |
| `agent/` (Go)                 | ~19.700 Go  | Node Agent ditulis ulang dalam Rust                                  |
| `database/migrations/`        | 33 SQL      | Schema fisik dipertahankan, migrasi baru memakai schema builder Rust |
| `tests/`                      | 40 file     | Test fitur Laravel + parity suite skenario                           |

Dua **batas proses** tetap dipertahankan karena alasan keamanan, walaupun kodenya
ikut distandarkan:

1. **Proses pemegang `/var/run/docker.sock`.** Control Plane tidak boleh memegang
   socket itu; ini keputusan arsitektur yang sudah ada dan tidak berubah.
2. **Proses yang menjalankan `codex` atas kode pelanggan.** Ia tidak memegang
   kredensial platform dan tidak boleh menumpang di container web.

Keduanya tetap binary/container terpisah, ditulis ulang dengan workspace, config,
dan gaya yang sama. Kalau "semuanya" berarti keduanya juga dilebur ke proses web,
itu keputusan keamanan terpisah dan rencana ini tidak melakukannya.

## 2. Fakta yang membentuk rencana

- **93 route file, 121 handler, 37 halaman, 123 komponen client.** API lama memakai
  envelope `{ data }` / `{ error }`; setelah migrasi, sebagian besar diganti props
  Inertia. Yang tetap JSON hanya health check dan stream (log, chat, event agent).
- **Schema PostgreSQL adalah kontrak.** Tabel Better Auth memakai nama camelCase
  ber-quote (`"user"`, `"session"`, `"account"`, `"organization"`, `"member"`) dan
  id `text`. Laravel for Rust mendukung ini lewat `#[model(table = "user")]` dan
  `#[column("createdAt")]`, jadi schema tidak perlu diganti nama saat cutover.
- **User lama dihapus, bukan dimigrasikan.** Password lama memakai scrypt
  (`salt_hex:key_hex`) yang tidak bisa dikonversi ke bcrypt tanpa plaintext. Sesuai
  keputusan, baris `user`/`account` lama beserta tenant-nya dibersihkan saat cutover;
  kolom `password` dan `remember_token` ditambahkan ke `"user"` lewat migrasi aditif,
  dan semua akun baru memakai bcrypt Laravel.
- **Secret memakai AES-256-GCM** `v1.<iv>.<tag>.<ciphertext>` dengan
  `ENV_ENCRYPTION_KEY` 32 byte. Implementasi Rust harus byte-compatible.
- **Session Better Auth tidak kompatibel.** Semua sesi lama berakhir saat cutover;
  karena user lama dihapus, tidak ada sesi atau password yang dibawa.
- **`features/admin/**` dilindungi ADR-0008.** File mengimpor `next/link`,
  `next/image`, `next/navigation`; solusinya alias modul di Vite, bukan edit file.
- **Test lama mengimpor handler langsung.** Setelah pindah, test ditulis dengan
  helper Laravel (`app.get`, `acting_as`, `assert_see`), dan parity dijaga lewat
  skenario end-to-end, bukan pemanggilan fungsi.
- **Build concurrency satu per node** dan tabel `job` dibaca `/admin/runs`. Semantik
  ini harus tetap, walaupun implementasinya pindah ke queue Laravel.

## 3. Prinsip

1. **Schema dulu, nama tabel kemudian.** Pertahankan schema fisik saat cutover;
   normalisasi nama tabel/kolom ke konvensi Laravel dilakukan sebagai migrasi
   terpisah setelah produksi stabil.
2. **Inertia sebagai jalur utama.** Halaman menerima props dari handler; form
   memakai `useForm`. API JSON tidak dipertahankan kecuali untuk stream dan health.
3. **Batas keamanan tidak dilonggarkan.** Docker socket dan eksekusi kode pelanggan
   tetap di proses terpisah.
4. **Satu penulis database.** Worker lama dan worker baru tidak pernah bersamaan.
5. **Parity diukur.** Tiap fase punya kriteria lulus yang bisa dijalankan.
6. **Produksi tetap Next.js sampai cutover.** Pengecualian sadar terhadap aturan
   deploy di `AGENTS.md`.

## 4. Struktur target

Mengikuti layout resmi Laravel for Rust:

```
laravel/
├── src/
│   ├── app.rs                 # Application::configure, auth, routing, middleware
│   ├── routes/{web,api,channels}.rs
│   ├── http/handlers/         # resource handler: index/show/store/update/destroy
│   ├── http/middleware/       # HandleInertiaRequests, otorisasi Organization
│   ├── models/                # #[model(table = "user")], factory, policy
│   ├── config/                # config section Rust
│   ├── console/               # command: worker, prune, rotate
│   ├── jobs/                  # build, rollback, backup, restore, scan
│   ├── events/ + listeners/
│   └── platform/              # service layer domain (state machine, quota, audit)
├── database/migrations/       # migrasi Rust; SQL lama disimpan di database/legacy/
├── resources/js/
│   ├── pages/                 # halaman Inertia
│   ├── components/            # komponen lama yang dipakai ulang
│   └── shims/next/            # alias next/link, next/image, next/navigation
├── tests/                     # feature test + test job terjadwal
└── .agents/skills/            # skill resmi framework, versi terkunci
```

Proses Compose setelah selesai:

```
laravel-app        Inertia + /api/health + stream
laravel-worker     queue:work + scheduler
node-agent         tetap proses terpisah, ditulis Rust
ai-codex-runtime   tetap proses terpisah, ditulis Rust
postgres, caddy, minio, cloudflared
```

## 5. Fase

### Fase 0 — Spike dan baseline (5–7 hari)

Membuktikan bagian yang paling mungkin gagal sebelum menulis puluhan ribu baris.

- **Spike A — schema & auth:** aplikasi `laravel new --rust` membaca salinan DB
  produksi lewat `#[model(table = "user")]`, login bcrypt, session cookie,
  keanggotaan Organization.
- **Spike B — Inertia + shim:** halaman login dan dashboard shell memakai komponen
  lama; alias `next/link`, `next/image`, `next/navigation` membuat
  `features/admin` tetap tidak diedit.
- **Spike C — stream:** NDJSON log Service dan event AI Agent jalan di Axum.
- **Spike D — Agent client:** klien Rust untuk `contracts/agent.openapi.yaml`
  (generate atau tulisan tangan) memanggil fake Agent.
- **Spike E — enkripsi:** buka ciphertext `v1.*` produksi dengan `aes-gcm` Rust.
- **Baseline migrasi:** schema lama ditandai sudah diterapkan; `laravel migrate`
  tidak mencoba membuat ulang tabel.

**Lulus bila:** kelima spike berjalan pada salinan DB produksi. Kalau A, B, atau E
gagal, hentikan dan evaluasi ulang target.

### Fase 1 — Fondasi dan auth (8–12 hari)

- Skeleton `laravel/`, CI (`cargo fmt`, clippy, `cargo test`, `npm run check`,
  `npm run build`), skill framework versi terkunci.
- Model untuk seluruh tabel yang ada; policy Organization/Platform Admin;
  pemetaan capability `use`/`manage`/`owner`.
- Auth lengkap: signup, signin, logout, reset password, verifikasi email, session,
  CSRF, OAuth Google/GitHub. Password memakai bcrypt Laravel; tidak ada verifier
  hash Better Auth.
- Layout, token warna, i18n, komponen shell, halaman auth.
- `GET /api/health` tetap `{status,database,migrations}`.

**Lulus bila:** signup → Organization pribadi → dashboard; login bcrypt; logout;
reset password; health check. Salinan DB produksi sudah dibersihkan dari user lama.

### Fase 2 — Domain dan dashboard (20–28 hari)

- Model + service layer: projects, services, deployments, volumes, environment
  variables, databases, storage, domains, backups, usage, members/invitations,
  abuse reports.
- Handler resource-oriented; validasi `Valid<T>`; otorisasi policy.
- Halaman Inertia untuk seluruh dashboard; form `useForm`; komponen lama dipakai
  ulang; `lib/*-client.ts` dipensiunkan bertahap.
- Quota, audit, suspension, custom domain, phpMyAdmin SSO.

**Lulus bila:** seluruh alur dashboard berjalan tanpa endpoint JSON lama, dan
skenario parity untuk domain ini hijau.

### Fase 3 — Deploy pipeline dan worker (15–20 hari)

- `node-agent` seam di Rust: operasi bernama, timeout, perlakuan 404/409/502 sama.
- Job build, rollback, backup, restore, scan; status Deployment tetap
  `queued → building → deploying → running/failed/cancelled`.
- Scheduled tasks: email outbox, auto-deploy poll, usage snapshot, preview expiry,
  host metrics, retensi, backup harian.
- Build log ditulis ke `build_log` saat stream berjalan.
- Tabel `job` lama dipetakan ke queue Laravel; halaman `/admin/runs` membaca
  status yang sama.

**Lulus bila:** deploy, cancel, rollback, backup, restore, auto-deploy lulus dengan
fake Agent; tidak ada Job yang diklaim dua worker.

### Fase 4 — Admin Console (12–16 hari)

- Seluruh halaman `app/admin/**` lewat Inertia, memakai `features/admin` tanpa edit.
- API admin: overview, metrics, telemetry, incidents, runs, workers, users,
  providers, usage, status, settings, findings, abuse reports.
- Screenshot parity per halaman.

**Lulus bila:** parity visual dan seluruh skenario admin lulus.

### Fase 5 — AI Chat dan AI Agent (12–18 hari)

- AI Chat pindah ke dalam aplikasi: provider client, transcript, usage, tool
  read-only, SSE. Kredensial provider tetap hanya di server.
- AI Agent: sesi, worktree, prompt, diff, event stream; eksekusi Codex tetap di
  proses terpisah tanpa kredensial platform.
- Hapus HMAC internal untuk chat; pertahankan HMAC untuk runtime Codex.

**Lulus bila:** chat streaming, riwayat, budget token, dan sesi agent lulus.

### Fase 6 — Node Agent dalam Rust (20–30 hari, setelah cutover)

- Port `agent/` dari Go: build BuildKit, Docker runtime, Caddy admin, MinIO,
  database engine, backup/restore, scanner, host metrics.
- Kontrak HTTP tidak berubah; test lama menjadi acuan perilaku.
- Node Agent baru dijalankan berdampingan di staging, lalu menggantikan yang lama.

**Lulus bila:** seluruh test Agent dan smoke test Docker/Caddy/MinIO lulus.

Fase ini sengaja diletakkan setelah cutover: nilainya paling kecil (Agent sudah
Rust-friendly, stabil, dan teruji) dan risikonya paling besar (Docker socket,
BuildKit, Caddy, MinIO).

### Fase 7 — Cutover dan pembersihan (5–8 hari)

1. Restore DB produksi ke staging; jalankan seluruh test + smoke manual.
2. Siapkan image `laravel-app` dan `laravel-worker`; tunnel masih ke Next.
3. Maintenance window: hentikan Control Plane + worker lama, jalankan
   `purge-legacy-users.sql` (hapus user Better Auth dan tenant-nya), jalankan
   migrasi aditif, start service baru, pindahkan origin `console.*`, verifikasi.
4. Rollback: kembalikan origin dan start image lama; schema tetap kompatibel.
5. Hapus aplikasi Next, `worker/`, dependency yang tidak terpakai; perbarui
   `AGENTS.md`, `README.md`, CI, dan runbook.

**Lulus bila:** health `200`, login, deploy, backup, dan AI Chat berjalan di
produksi; rollback sudah diuji sekali di staging.

## 6. Pemetaan istilah

| Sekarang                | Laravel for Rust                                 |
| ----------------------- | ------------------------------------------------ |
| `app/**/page.tsx`       | `src/http/handlers/**` + `resources/js/pages/**` |
| `app/api/**/route.ts`   | `src/routes/api.rs` + handler                    |
| `lib/platform/**`       | `src/platform/**` (service layer)                |
| `lib/*-client.ts`       | props Inertia / `useForm`                        |
| `components/**`         | `resources/js/components/**`                     |
| `features/admin/**`     | disalin apa adanya + shim `next/*`               |
| `worker/index.mts`      | `#[job]` + `laravel queue:work` + schedule       |
| `scripts/migrate.mts`   | `laravel migrate` + baseline schema lama         |
| Better Auth             | guard/session Laravel bawaan (bcrypt)            |
| `withOrg` / `withAdmin` | middleware + `#[policy]`                         |
| `React.cache()` session | context/cache request Laravel                    |

## 7. Risiko

| Risiko                                   | Dampak                     | Mitigasi                                                              |
| ---------------------------------------- | -------------------------- | --------------------------------------------------------------------- |
| Framework beta 0.x                       | build rusak saat upgrade   | pin versi + lockfile; upgrade hanya di luar migrasi                   |
| Hash password tidak kompatibel           | user lama tidak bisa login | user lama dihapus sesuai keputusan; semua akun baru bcrypt            |
| Enkripsi tidak byte-compatible           | secret lama tidak terbaca  | uji ciphertext produksi di Spike E                                    |
| `features/admin` terpaksa diedit         | melanggar ADR-0008         | shim `next/*`, diff harus kosong                                      |
| Dua penulis DB                           | data korup                 | satu writer, maintenance window                                       |
| Inertia memaksa tulis ulang 123 komponen | Fase 2 membengkak          | komponen presentasional dipakai ulang; hanya wiring data yang berubah |
| Port Go Agent                            | risiko Docker/Caddy/MinIO  | fase terpisah setelah produksi stabil                                 |
| Scope merayap                            | tidak selesai              | ruang lingkup dikunci di Bagian 1                                     |

## 8. Estimasi

Satu developer yang familiar Rust, React, dan Laravel:

| Sampai                            | Hari kerja |
| --------------------------------- | ---------- |
| Cutover (Fase 0–5 + 7)            | 65–90      |
| Termasuk Node Agent Rust (Fase 6) | 85–120     |

Angka ini di luar masa belajar framework dan di luar cutover berulang. Fase 0
adalah gerbang: lebih murah berhenti di sana daripada menemukannya di Fase 3.

## 9. Peta tiket (usulan)

| #   | Tiket                                       | Fase |
| --- | ------------------------------------------- | ---- |
| 01  | Skeleton `laravel/`, CI, skill framework    | 0    |
| 02  | Spike schema + auth bcrypt                  | 0    |
| 03  | Spike Inertia + shim `next/*`               | 0    |
| 04  | Spike stream + Agent client + enkripsi      | 0    |
| 05  | Baseline migrasi schema lama                | 0    |
| 06  | Model, policy, capability                   | 1    |
| 07  | Auth lengkap + OAuth, pembersihan user lama | 1    |
| 08  | Layout, token, i18n, shell                  | 1    |
| 09  | Projects, Services, Deployments             | 2    |
| 10  | Databases, Storage, Domains, Backups        | 2    |
| 11  | Environment variables + enkripsi            | 2    |
| 12  | Members, invitations, settings, abuse       | 2    |
| 13  | Node Agent seam + job build/rollback        | 3    |
| 14  | Backup, restore, scan                       | 3    |
| 15  | Scheduled tasks + auto-deploy               | 3    |
| 16  | Admin Console + metrics                     | 4    |
| 17  | AI Chat                                     | 5    |
| 18  | AI Agent runtime                            | 5    |
| 19  | Node Agent Rust                             | 6    |
| 20  | Cutover, rollback, pembersihan              | 7    |

## 10. Langkah pertama

Fase 0, tiket 01–02: buat aplikasi Laravel for Rust di `laravel/`, arahkan ke
salinan DB produksi, dan buktikan signup + login bcrypt + session guard bekerja.
Itu satu-satunya bukti yang menentukan apakah sisa rencana ini layak dikerjakan.
