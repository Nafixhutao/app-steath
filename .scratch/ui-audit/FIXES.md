# Log Perbaikan Anti-Slop

Tanggal: 2026-12-04. Basis: `ANTISLOP-AUDIT.md` (76 temuan, 3 laporan area).

Gerbang yang dijalankan setelah perubahan: `npm run check` (54 file bersih), `npm run types:check` (0 error), `npm run build` (sukses), `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.

## P0 — selesai

| Temuan | Perbaikan | Bukti |
|---|---|---|
| PUB-09 flash reset password tidak dirender | `Auth/ForgotPassword.tsx` membaca `usePage().props.status`, render `role="status"` | `src/http/middleware/handle_inertia_requests.rs:10` sudah membagikan prop |
| ADM-01 / TEN-01 / PUB-01/02 kontras | 213 pemakaian `text-zinc-500`/`text-zinc-600` → `text-zinc-400`; `zinc-500/600` tersisa hanya pada dot non-teks | `grep -rn "text-zinc-500\|text-zinc-600" resources/js` = 0 |
| ADM-19 / TEN-19 / PUB-18 `lang="en"` | `lang="id"` | `resources/views/app.html:2` |
| ADM-04/05 / TEN-05 nav tanpa jalur mobile | kedua shell: `hidden lg:flex` + tombol Menu `aria-expanded`/`aria-controls`, panel `min-h-11`, `aria-current="page"` | `components/console-shell.tsx`, `components/admin-shell.tsx` |
| ADM-06 / TEN-21 / PUB-11 label & semantik | `Field` bersama dengan `htmlFor`/`aria-describedby`/`role="alert"`; label cari + `sr-only`; tombol keluar dari `<label>`; Database & Backup jadi `<table>` + `scope="col"` | `components/ui.tsx`, `Databases/Index.tsx:84`, `Backups/Index.tsx:110` |
| TEN-07 modal tanpa Escape/focus | satu `Modal` bersama (`role="dialog"`, `aria-modal`, Escape, backdrop, tombol tutup); 6 modal dimigrasi, `Modal`/`Field` lokal dihapus | `components/ui.tsx` |
| ADM-11 / ADM-12 afordansi | `cursor: pointer` untuk `button` di `app.css` (atribut, bukan kelas baru) + `buttonClass` dengan hover/active/focus/disabled | `resources/css/app.css`, `components/ui.tsx` |
| ADM-10 / TEN-23 target & nama tombol | tombol arsip & hapus sesi: `aria-label`, `size-8`, `aria-hidden` glyph; tab AiAgent `role="tablist"/"tab"/aria-selected` + garis aktif | `Admin/AiChat.tsx`, `AiAgent/Index.tsx` |
| TEN-08 CPU null → 0 | kapasitas Dashboard menampilkan "Belum diukur" alih-alih meter 0 | `pages/Dashboard.tsx` |
| TEN-09 / TEN-13 kuota palsu | literal `3`/`2`/`1` dan `databases + 1` dihapus; hanya angka dari server | `Projects/Index.tsx`, `Projects/Show.tsx`, `Usage/Index.tsx` |
| PUB-15 Error dead end | halaman Error gelap dengan `h1`, status, dua aksi, `<Head>` | `pages/Error.tsx` |
| ADM-17 / TEN-18 em dash | 18 placeholder → "belum ada"/kata jujur | `grep -rn "—" resources/js` = 0 |

## P1 — selesai

- **Primitif bersama** `resources/js/components/ui.tsx`: `buttonClass`, `inputClass`, `panelClass`, `statusLabel` (30 status, Indonesia), `Badge`, `Dot`, `Stat`, `Empty`, `Field`, `Modal`. `admin-ui.tsx` di-rebase ke primitif ini.
- **Peta status** 5 salinan → satu `statusLabel`; label Inggris/Indonesia campur dihapus (`Berjalan`, `Gagal`, `Antre`, `Membangun`, `Menerapkan`, `Selesai`). Nav admin di-Indonesia-kan (Ringkasan … Pengaturan).
- **Auth**: satu `AuthShell` + `authInputClass`/`authSubmitClass` (empat halaman), glow/grid/glass/shadow dihapus, target sentuh `h-11`, error terhubung `aria-describedby`, AbuseReport ikut pola yang sama dan latar `#08090a`.
- **Font**: `&display=swap`, `instrument-serif` dilepas (tidak dipakai), `theme-color` + `rel="icon"` ditambahkan.
- **Payload mati**: `pages/Welcome.tsx`, `resources/js/welcome/`, `resources/images/{sky.webp,laravel.svg}`, `src/http/handlers/welcome.rs` + `mod` dihapus. Build tidak lagi memuat ~340 KB aset mati.
- **Vendor split** (`vite.config.ts`): entry `app.js` 351 KB → 5,7 KB; React+ReactDOM+Inertia dipisah ke `inertia-*.js` (345 KB, hash stabil antar deploy). Page chunk tetap terpisah.
- **Admin Dashboard** jadi layar triase: Job gagal / Node tidak sehat / Deployment gagal di atas, 8 total platform di `<details>`.
- **AiChat**: daftar percakapan `max-h` + scroll, `motion-reduce:animate-none`, `role="status" aria-live="polite"`, key stabil, banner sukses (emerald) terpisah dari error (red).
- **Panel/tipe**: `rounded-lg` → `rounded-xl` pada panel AiAgent setingkat; `inputClass` lokal dihapus di AiAgent/Settings/Domains.
- **Kopi**: "menunggu Node Agent (Fase 3)" → "Angka CPU/RAM belum tersedia."; "trigger database" → "Kami membuat Organization pribadi untuk Anda secara otomatis."; judul admin Inggris → Indonesia ("Antrean Job", "Job gagal", "Laporan abuse", "Cari lintas Organization").
- **Undangan** memakai kanvas `#08090a` yang sama.

## Masih tersisa (butuh keputusan atau sengaja ditunda)

1. **Identitas produk** (PUB-06, PUB-16): aksen `#f6821f` identik dengan oranye Cloudflare, monogram "S", nama "Stealth" vs "Stealth Hosting". Ini keputusan pemilik, bukan perbaikan mekanis.
2. **`DESIGN.md`** belum ada. Arah de-facto: console operasional gelap, ENERGY 1 / RHYTHM 1 / MOTION 1.
3. **Skala tipe** (TEN-15) belum dikunci: masih ada rentang 9.5–24 px dan tiga gaya `h2`.
4. **Drift sisa di halaman yang tidak disentuh**: `Members/Index.tsx`, `Organizations/Index.tsx` (bentuk badge/role), `Invitations/Show.tsx` (gaya kartu). Fungsional dan kontras sudah lolos.
5. **Peta status lokal** di `Databases/Index.tsx`, `Backups/Index.tsx`, `Domains/Index.tsx` (label Indonesia yang benar, hanya belum memakai peta bersama).
6. **`Admin/Settings.tsx` vs `Admin/Providers.tsx`** menampilkan tabel OAuth/Email yang sama — duplikasi konten produk, perlu keputusan rumah tunggal.
7. **AiChat INP** (ADM-16): key stabil sudah; `memo` per pesan dan pembatasan 2000 baris LogStream belum.
8. **Proxy kuota Project/Service/Database**: handler belum mengirim props limit, jadi halaman menampilkan hitungan tanpa penyebut. Kalau kuota ingin tampil lagi, tambahkan prop di handler.
9. **Ukuran chunk `inertia-*.js` 345 KB** masih besar; itu React+Inertia itu sendiri. Optimasi berikutnya hanya berarti kalau mau React Server Components/preact — di luar cakupan audit.
10. **LCP/INP/CLS belum diukur**; butuh trace browser, bukan audit statis.
