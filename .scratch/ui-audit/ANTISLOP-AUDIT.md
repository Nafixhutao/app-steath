# Audit Anti-Slop — Ringkasan Gabungan

Tanggal: 2026-12-04 · Skill: `antislop` (core) + `antislop-ui` (dipasang dari `github.com/miqdadbadjuber/anti-slop`) · Mode: audit statis, read-only, tanpa build/browser.

Laporan detail:

| Area | File | Temuan |
|---|---|---:|
| Admin (16 halaman + komponen) | `admin-pages.md` | 19 (8H / 7M / 4L) |
| Tenant & shared (17 halaman) | `tenant-pages.md` | 25 (7H / 11M / 7L) |
| Public/Auth + performa | `public-and-perf.md` | 32 (8H / 13M / 11L) |
| **Total** | | **76 (23H / 31M / 22L)** |

23 temuan High, tetapi hanya beberapa yang benar-benar berdiri sendiri: sisanya adalah pola sistemik yang sama diulang di 3 area (kontras teks, shell tanpa jalur mobile, `lang` dokumen, label field, em dash). Setelah deduplikasi, ada **±28 masalah nyata**.

---

## 1. P0 — Bug dan pelanggaran Hard Gate

### 1.1 Flash sukses reset password tidak pernah dirender (PUB-09)
- `src/http/handlers/passwords.rs:38` mengirim `Redirect::back().with("status", …)`, dan `src/http/middleware/handle_inertia_requests.rs:10` sudah membagikannya sebagai prop `status`.
- `resources/js/pages/Auth/ForgotPassword.tsx` tidak membaca prop itu sama sekali (grep = 0). Setelah submit, layar kembali identik → pengguna mengira gagal dan mengirim ulang.
- Perbaikan: baca `usePage().props.status`, render `role="status"` di atas form (pola sudah ada di `AbuseReport.tsx:22-26`).

### 1.2 Kontras teks sekunder gagal WCAG AA (ADM-01, TEN-01, PUB-01/02)
- `text-zinc-500` = 4.12:1 (3.97:1 di atas kartu `#0e0f10`) dan `text-zinc-600` = 2.58:1 (2.48:1) pada teks 9.5–13 px di atas `#08090a`. Ambang normal text 4.5:1.
- 62 titik di admin + puluhan di tenant/public: header tabel, timestamp, email user, deskripsi halaman, footer auth.
- Perbaikan mekanis: teks informatif → `text-zinc-400` (7.78:1), `zinc-500` hanya untuk ikon/garis, `zinc-600` hanya untuk disabled.

### 1.3 Dokumen ber-`lang="en"` untuk UI Indonesia (ADM-19, TEN-19, PUB-18)
- `resources/views/app.html:2`. Satu atribut, dampak ke seluruh dokumen (screen reader + terjemahan otomatis).
- Perbaikan: `lang="id"`.

### 1.4 Shell tanpa jalur mobile (ADM-04, ADM-05, TEN-05)
- `components/console-shell.tsx:74` — 11 tautan dalam header `h-14` tanpa wrap/menu → halaman bergeser horizontal di bawah ~900 px.
- `components/admin-shell.tsx:95-119` — 16 tautan datar jadi 3–4 baris sticky (~160 px) di 375 px, target ~31 px, state aktif hanya tint.
- Perbaikan: `hidden md:flex` + trigger mobile (`<details>`/sheet), `aria-current`, target `min-h-11`.

### 1.5 Form dan tabel tanpa semantik/nama aksesibel (ADM-06, TEN-21, PUB-11)
- Admin: 4 input provider, select model, select status Abuse/Incidents, input cari — placeholder-only; 0 `aria-*` di 21 file.
- Tenant: input pencarian tanpa label; tombol `Simpan` bersarang di dalam `<label>` (`Services/Show.tsx:209-224`); daftar Database/Backup berupa `div` grid tanpa `<table>`.
- Auth: error validasi tidak punya `aria-describedby`/`aria-invalid`/`role="alert"` (hanya Login yang punya `aria-invalid`).

### 1.6 Modal ad-hoc tanpa Escape/focus trap (TEN-07)
- 6 modal (`Projects/Index.tsx:144`, `Projects/Show.tsx:797`, `EnvironmentVariables/Index.tsx:289`, `Backups/Index.tsx:190`, `Settings/Index.tsx:191`, `Services/Show.tsx:472`), tanpa `role="dialog"`, `aria-modal`, `onKeyDown`; modal Settings bahkan tanpa tombol tutup.
- Perbaikan: satu komponen `Modal` bersama (lihat §2.1).

### 1.7 Afordansi kontrol hilang (ADM-11, ADM-12)
- `cursor-pointer` hanya 2 kemunculan; semua `<button>` menampilkan panah.
- Tombol primer `bg-[#f6821f]` tanpa `hover:`/`active:` (AiChat, Incidents) — satu-satunya tombol yang tidak bereaksi.
- Target sentuh 13–40 px: tombol arsip "×" 13 px (`Admin/AiChat.tsx:613`), kontrol public 38–40 px (`AbuseReport.tsx:4,116`) di bawah 44 px.

### 1.8 Informasi yang salah, bukan sekadar tidak rapi
- `Dashboard.tsx:240-260` merender `usage.totals.cpu ?? 0` → "belum diukur" tampil sebagai pemakaian 0 dari kapasitas.
- `Projects/Index.tsx:28` meng-hardcode kuota `3`/`2`/`1`; tombol Create mati walau kuota server berbeda.
- `Usage/Index.tsx:138-143` memakai penyebut karangan `databases + 1` → bar 50% berarti "3 dari 6" padahal label "3".

### 1.9 Halaman Error adalah jalan buntu (PUB-15)
- `resources/js/pages/Error.tsx:11-17` — putih, tanpa `h1`, tanpa tautan kembali, di produk yang seluruhnya gelap. Dicapai lewat `handle_inertia_requests.rs:15`, jadi ini halaman berfrekuensi tinggi setelah login.

### 1.10 Em dash sebagai placeholder (ADM-17, TEN-18)
- 18 kemunculan U+2014 sebagai glyph nilai kosong (timestamp, error, provider, commit, health path). Hard Gate R-02 bersifat absolut; perbaikan kosmetik: `-` atau kata jujur ("belum ada", "tidak tersedia", "belum diukur").

---

## 2. P1 — Konsistensi sistem (akar dari sebagian besar temuan Medium)

### 2.1 Belum ada primitif bersama
Markup yang sama disalin lalu menyimpang:

| Elemen | Varian | Contoh |
|---|---|---|
| Tombol primer | 3+ (tinggi 32/34 px, padding, hover berbeda, satu `bg-amber-500`) | `Dashboard.tsx:137`, `Projects/Show.tsx:163`, `Services/Show.tsx:246` |
| Badge status | 4 bentuk untuk makna sama | `Dashboard.tsx:318`, `Services/Show.tsx:136`, `Organizations/Index.tsx:56`, `Members/Index.tsx:216` |
| Empty state | 6 padding + 4 ukuran judul | `Dashboard.tsx:185`, `Projects/Index.tsx:87`, `Services/Index.tsx:69`, `Backups/Index.tsx:116` |
| Modal | `max-w-md` vs `max-w-lg`, dengan/tanpa `✕` | `Projects/Index.tsx:145` vs `Settings/Index.tsx:192` |
| Peta status | 5 salinan, label Inggris/Indonesia campur | `Dashboard.tsx:59-66`, `Deployments/Show.tsx:33-49`, `Services/Show.tsx:65-81`, `Services/Index.tsx:27-43`, `Projects/Show.tsx:81-97` |
| Kartu statistik | 3 varian | `Dashboard.tsx:75`, `Usage/Index.tsx:255`, `Backups/Index.tsx:256` |
| Panel | `rounded-xl` vs `rounded-lg` untuk level sama | `AiAgent/Index.tsx:272,283,340,376` |
| Auth card | 3 lebar, 2 radius, 3 ukuran `h1`, 2 perataan brand | `Login.tsx:28` vs `Register.tsx:17` |

Perbaikan: satu `components/ui.tsx` (string kelas dari TS, diizinkan AGENTS.md) berisi `Button`, `Stat`, `Badge`, `Empty`, `Modal`, `Field`, `statusLabel` — lalu migrasi inkremental per halaman. Ini yang menghapus 4 varian badge, 6 empty state, dan drift label sekaligus.

### 2.2 Skala tipe 15 langkah arbitrer (TEN-15)
`9.5 → 24 px` setengah piksel; tiga gaya `h2` untuk level yang sama; label uppercase dipakai di sebagian seksi saja. Kunci 6 langkah: 11 / 12 / 13 / 15 / 20 / 24.

### 2.3 Dekorasi tanpa tujuan di halaman Auth (PUB-03/04/05, PERF-07)
Recipe identik di 4 halaman: near-black + radial orange glow + glass card + (Login) grid biru 44 px bermasker, ditambah shadow 60–70 px. Tidak ada hierarki yang dilayani; blur di kartu 90% opak hanya membayar compositing.
Perbaikan: permukaan solid, satu aksen pada wordmark/focus ring, hapus grid dan shadow.

### 2.4 Font eksternal memblokir render, tanpa `font-display` (PERF-01/02, PERF-03)
`resources/views/app.html:6-7` memuat stylesheet Bunny di `<head>`; CSS yang dikembalikan tidak punya `font-display` (diverifikasi dengan fetch), plus `instrument-serif` dimuat padahal `font-serif` tidak dipakai.
Perbaikan minimal: `&display=swap`, buang serif; lebih baik self-host dua woff2 + `preload`.

### 2.5 Payload mati (PERF-05, PUB-17, TEN-16)
`/` dialihkan ke `/login` (`src/routes/web.rs:11`) dan `welcome.rs` tidak dirutekan, tetapi build masih mengirim `terrain.js` 165 KB + `sky.webp` 167 KB + `Welcome` chunk (~340 KB) dan handler Rust mati. Hapus halaman, aset, dan handler.

### 2.6 Entry chunk monolitik (PERF-04)
`app-D2h0ByLx.js` 351 KB raw / 108 KB gzip memuat React+ReactDOM+Inertia inline; `vite.config.ts` tanpa `manualChunks`. Page chunk sudah sehat (40 entri, terbesar 20 KB). Vendor split membuat hash vendor stabil antar deploy.

### 2.7 Ikon/bahasa/format yang belum satu suara
- Nav admin masih Inggris ("Overview", "Runs", "Workers") di UI Indonesia (ADM-18).
- `Admin/Settings.tsx` dan `Admin/Providers.tsx` menampilkan tabel OAuth/Email yang sama (duplikasi konten, C-3).
- `title` dipakai sebagai satu-satunya nama tombol (ADM-10, TEN-23); tab AiAgent tanpa `role="tab"`/`aria-selected`.
- `animate-pulse` tanpa `motion-reduce` (ADM-15); `motion-reduce:` tidak ada di seluruh JS.

---

## 3. P2 — Kualitas, identitas, dan performa yang perlu keputusan pemilik

- **Dashboard admin adalah 8 kartu statistik setara** (ADM-07); pekerjaan layar ini "apa yang rusak" (Job gagal, Node tidak sehat, Deployment gagal) tidak punya peringkat.
- **AiChat**: daftar percakapan tumbuh tanpa `max-h` (ADM-09), re-render seluruh transcript per token + `key={index}` (ADM-16, belum diukur), LogStream menyimpan 2000 baris.
- **Identitas**: aksen `#f6821f` identik dengan oranye brand Cloudflare, monogram "S", dan nama "Stealth Hosting" vs "Stealth" (PUB-06, PUB-16). Tidak bisa diselesaikan lewat filter; butuh keputusan nama/mark.
- **Metadata**: tanpa `theme-color` dan `<link rel="icon">` deklaratif (PERF-08).
- **Jargon internal bocor**: "menunggu Node Agent (Fase 3)" (`Usage/Index.tsx:122`), "trigger database" (`Register.tsx:31`).
- **Belum ada `DESIGN.md`/dial tertulis** — arah de-facto konsisten: *console operasional gelap, ENERGY 1 / RHYTHM 1 / MOTION 1*. Tulis satu baris agar keputusan berikutnya tidak diulang dari nol.

---

## 4. Yang sudah benar (jangan dirombak)

1. **Nol data karangan** — semua angka dari prop server; tidak ada "+12%", testimoni, logo, atau klaim trust fiktif.
2. **Disiplin visual** — nol gradient/glow/shadow di dalam console (hanya auth), aksen tunggal, warna status semantik, `shadow-2xl` hanya pada modal.
3. **Status tidak pernah warna-saja** — `StatusBadge` selalu berteks.
4. **Semua rute nav nyata** — 16 href admin cocok dengan `src/routes/web.rs:133-157`; semua tautan auth resolve.
5. **Empty state menyebut sebab + langkah** (walau 6 varian gayanya).
6. **Struktur dokumen benar** — satu `h1` per halaman, `<main>` landmark, heading tanpa lompatan level.
7. **Motion tenang** — hanya `transition` hover; terrain mematuhi `prefers-reduced-motion`.
8. **Code splitting sehat** — 40 page chunk, tidak ada library ikon/chart/date/animation di entry.
9. **Tabel admin** sudah `overflow-x-auto`; tidak memaksa halaman melebar.
10. **Dark theme beralasan** — console infrastruktur, bukan tren.

---

## 5. Batasan audit

- Statis: tanpa build, tanpa browser, tanpa screenshot. Temuan mobile adalah inferensi dari kelas; LCP/INP/CLS **tidak diukur** — jangan kutip sebagai angka lapangan.
- Kontras dihitung dari hex utility Tailwind terhadap `#08090a`/`#0e0f10`, bukan sampling piksel.
- R-35 (gate visual) belum dijalankan; ia milik fix pass.
- Skill `antislop-ui`: penilai keamanan installer melaporkan **Snyk medium risk (1 issue)**; isi skill hanya Markdown + 2 referensi, tanpa skrip.

## 6. Urutan eksekusi yang disarankan

1. **Pass A (1 sesi, mekanis):** PUB-09, kontras, `lang="id"`, em dash, `cursor-pointer`/hover, label field, `aria-describedby`, `font-display=swap`.
2. **Pass B (komponen):** `components/ui.tsx` (Button/Stat/Badge/Empty/Modal/Field + peta status), lalu migrasi Dashboard, Projects, Services, Admin.
3. **Pass C (shell & halaman):** nav mobile kedua shell, tabel Database/Backup responsif, Error page, null → "Belum diukur", hapus kuota hardcode.
4. **Pass D (perf & sisa):** hapus Welcome + aset + handler, vendor split, auth card bersama + hapus glow/grid/glass, batasi daftar AiChat.
5. **Keputusan pemilik:** identitas (nama/mark/aksen) dan `DESIGN.md`.
