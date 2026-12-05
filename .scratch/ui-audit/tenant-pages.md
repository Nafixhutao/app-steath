# Audit Anti-Slop — Tenant & Shared Pages

Ringkasan: 17 halaman tenant ditambah `app.tsx` dan `resources/js/welcome/**` sudah punya arah visual yang konsisten (aksen tunggal `#f6821f`, permukaan `bg-white/[0.02]` + `border-white/10`, radius `xl/md/full` terpisah rapi), dan hampir semua angka yang tampil berasal dari props nyata. Masalahnya bukan slop dekoratif, melainkan **eksekusi komponen bersama yang belum pernah dijadikan komponen**: shell tanpa status aktif dan tanpa jalur mobile, tabel grid berpiksel tetap yang terpotong di layar sempit, 6 modal ad-hoc tanpa Escape/`role="dialog"`, dan 3 varian tombol primer + 3 varian kartu statistik yang disalin-tempel dengan string kelas yang menyimpang. Skor keparahan: **7 high / 11 medium / 7 low**. Mode: audit read-only (`antislop active: after (session override)`, dipilih oleh instruksi "AUDIT ONLY" + deliverable laporan).

---

## Temuan

### Visual & Color

#### TEN-01 — Kontras teks muted di bawah WCAG AA
- **Severity**: High
- **Rule**: R-25
- **Lokasi**: `resources/js/pages/Organizations/Index.tsx:68`, `resources/js/pages/AiAgent/Index.tsx:321`, `resources/js/pages/AiAgent/Index.tsx:445`, `resources/js/pages/Dashboard.tsx:76`, `resources/js/pages/Databases/Index.tsx:99`
- **Tell**: `text-zinc-600` dan `text-zinc-500` dipakai untuk teks 9.5–12 px di atas kanvas `bg-[#08090a]`.
  - `Organizations/Index.tsx:68` → `text-[11.5px] text-zinc-600">Sedang dipakai`
  - `AiAgent/Index.tsx:321` → `truncate text-[10px] text-zinc-600`
  - `AiAgent/Index.tsx:445` → `text-[10px] text-zinc-600`
  - `Dashboard.tsx:76` → `text-[11.5px] tracking-wide text-zinc-500 uppercase`
- **Why**: rasio kontras dihitung dari nilai sRGB (bukan pengukuran lab): `#71717a` (zinc-500) pada `#08090a` ≈ **4.1:1**, `#52525b` (zinc-600) ≈ **2.8:1**. Teks 11.5 px adalah "normal text", jadi ambangnya 4.5:1. Label quota, tanggal, dan nama Project jadi tidak terbaca di layar redup, dan ini menyebar di hampir semua halaman.
- **Fix**: naikkan satu langkah untuk teks informatif: `text-zinc-500` → `text-zinc-400` (≈7.3:1) dan `text-zinc-600` → `text-zinc-500` hanya bila ukurannya ≥ 14 px; untuk metadata 10 px pakai `text-zinc-400`. Jangan pakai `zinc-600` di atas `#08090a` sama sekali. Tailwind-only, tanpa token baru.

#### TEN-02 — Tiga netral gelap berbeda untuk satu produk, plus aksen merah asing di progress bar
- **Severity**: Medium
- **Rule**: R-29
- **Lokasi**: `resources/js/components/console-shell.tsx:63`, `resources/js/pages/Invitations/Show.tsx:28`, `resources/js/pages/Settings/Index.tsx:192`, `resources/js/app.tsx:7`
- **Tell**:
  - shell: `min-h-screen bg-[#08090a] text-zinc-100`
  - halaman undangan: `bg-[#0a0b0d]`
  - semua modal: `bg-[#101214]`
  - progress Inertia: `progress: { color: '#F53003' }`
- **Why**: `#08090a`, `#0a0b0d`, `#101214` adalah tiga near-black yang tidak bisa dibedakan mata tetapi berbeda nilai, jadi "warna permukaan" berhenti jadi keputusan dan menjadi sisa salin-tempel. `#F53003` adalah merah Laravel, bukan keluarga `#f6821f`/`red-400` yang dipakai produk; progress bar jadi kilatan warna keempat.
- **Fix**: satu ramp netral: kanvas `bg-[#08090a]` (sudah dipakai shell), permukaan naik `bg-white/[0.02]`, modal `bg-[#0b0c0e]` (atau tetap `#101214` tapi ganti kanvas modal ke token yang sama), dan halaman undangan memakai `bg-[#08090a]`. `app.tsx:7` → `color: '#f6821f'`.

#### TEN-03 — Radius panel menyimpang di dua halaman
- **Severity**: Medium
- **Rule**: R-11
- **Lokasi**: `resources/js/pages/AiAgent/Index.tsx:272`, `:283`, `:340`, `:376`, `resources/js/pages/Settings/Index.tsx:249`
- **Tell**: mayoritas panel `rounded-xl` (`Dashboard.tsx:173`, `Domains/Index.tsx:84`, `Backups/Index.tsx:107`), tetapi AiAgent memakai `rounded-lg border border-white/10 bg-white/[0.02] p-5` untuk panel yang sama levelnya, dan kartu Quota memakai `rounded-lg border border-white/10 bg-black/20 px-3 py-2.5`.
- **Why**: `rounded-xl` adalah bahasa "kartu"; `rounded-lg` di dalam shell yang sama membuat halaman AI Agent terlihat dari sistem desain lain. Radius adalah alat hierarki (R-11), bukan variasi acak.
- **Fix**: ganti empat `rounded-lg` panel AiAgent menjadi `rounded-xl`; kartu Quota tetap `rounded-lg` karena ia bersarang (radius dalam < radius luar) — itulah satu-satunya pengecualian yang perlu ditulis alasannya.

#### TEN-04 — Status yang sama direpresentasikan dengan empat bentuk berbeda
- **Severity**: Medium
- **Rule**: R-09, R-13
- **Lokasi**: `resources/js/pages/Dashboard.tsx:318`, `resources/js/pages/Projects/Index.tsx:131`, `resources/js/pages/Services/Show.tsx:136`, `resources/js/pages/Organizations/Index.tsx:56`, `resources/js/pages/Members/Index.tsx:216`
- **Tell**:
  - pil terisi + tanpa dot (status Project): `rounded-full px-2 py-0.5 text-[10.5px] font-medium ... bg-emerald-400/10 text-emerald-300`
  - dot saja (status Project yang sama): `size-1.5 rounded-full bg-emerald-400`
  - pil berbingkai + dot (status Service): `rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[12px]`
  - kotak `rounded` (badge Aktif Organization): `rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px]`
  - pil berbingkai (role): `rounded-full border border-white/10 px-2.5 py-0.5 text-[11.5px]`
- **Why**: badge status sebenarnya fungsional (R-09 lolos), tetapi lima bentuk untuk makna "status/role" membuat pembaca harus belajar ulang tiap halaman, dan `rounded-full` + border + dot di `Services/Show.tsx:136` mendekati kombinasi penuh yang dilarang R-09.
- **Fix**: dua bentuk saja: **dot + label** untuk status mesin (pakai `size-1.5 rounded-full`), **pil terisi tanpa border** untuk status entitas (`rounded-full px-2 py-0.5 text-[11px] font-medium`). Hapus varian `rounded` di `Organizations`/`AiAgent`.

---

### Layout & Components

#### TEN-05 — Shell tanpa jalur mobile: 11 tautan dalam satu baris, tidak pernah wrap
- **Severity**: High
- **Rule**: R-03
- **Lokasi**: `resources/js/components/console-shell.tsx:65`, `:74`, `:79`
- **Tell**: `mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6` membungkus `<nav className="flex items-center gap-1">` yang merender 11 tautan (`navigation` di `:22-34`) plus logo, nama Organization, email, dan tombol `Keluar`. Tidak ada `flex-wrap`, `overflow-x-auto`, `hidden md:flex`, tombol menu, `aria-expanded`, atau sheet.
- **Why**: di bawah ~1050 px, deretan 11 tautan + blok identitas melampaui lebar kontainer tanpa mekanisme apa pun, jadi isinya meluber ke samping (R-03: horizontal overflow) atau menghimpit logo. Ini shell yang dipakai di **setiap** halaman, jadi cacatnya dibayar di setiap navigasi.
- **Fix**: `<nav>` → `hidden md:flex`, tambah tombol `md:hidden` dengan `aria-expanded` + `aria-controls` yang membuka panel `fixed inset-x-0 top-14 ... md:hidden`; di dalam panel, tautan jadi `flex min-h-11 items-center px-4`. Blok identitas kanan → `hidden sm:flex`. Semua utility, tanpa CSS baru.

#### TEN-06 — Tabel grid berpiksel tetap terpotong di layar sempit
- **Severity**: High
- **Rule**: R-03
- **Lokasi**: `resources/js/pages/Databases/Index.tsx:83`, `:93`, `resources/js/pages/Backups/Index.tsx:108`, `:123`
- **Tell**:
  - `grid grid-cols-[1fr_140px_130px_170px] gap-3 border-b border-white/10 px-5 py-2.5` (header) dan baris dengan string yang sama, dibungkus `overflow-hidden rounded-xl` (`:82`).
  - `grid-cols-[1fr_150px_130px_110px_170px_90px]` untuk Backup.
- **Why**: total kolom tetap 440 px (Database) dan 650 px (Backup) sebelum `gap-3` dan `px-5`. Karena induknya `overflow-hidden`, kolom "Penyimpanan"/"Dibuat" **terpotong tanpa scroll**, bukan menyusut. Di 375 px, pengguna kehilangan kolom yang justru dipakai memutuskan (kuota, waktu backup).
- **Fix**: jadikan baris kartu di bawah `md`: `grid grid-cols-1 gap-1 md:grid-cols-[1fr_140px_130px_170px]`, dan render label kolom hanya `hidden md:grid`; nilai sel diberi `md:text-right`/`tabular-nums` yang sudah ada. Alternatif satu baris: `overflow-x-auto` pada wrapper + `min-w-[640px]` pada grid, tetapi kartu bertumpuk lebih terbaca untuk data ini.

#### TEN-07 — Enam modal tanpa Escape, tanpa `role="dialog"`, tanpa focus trap
- **Severity**: High
- **Rule**: R-26, R-32
- **Lokasi**: `resources/js/pages/Projects/Index.tsx:144`, `resources/js/pages/Projects/Show.tsx:797`, `resources/js/pages/EnvironmentVariables/Index.tsx:289`, `resources/js/pages/Backups/Index.tsx:190`, `resources/js/pages/Settings/Index.tsx:191`, `resources/js/pages/Services/Show.tsx:472`
- **Tell**: markup identik `fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16` + `<div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#101214] shadow-2xl">`, tanpa `role="dialog"`, `aria-modal`, `onKeyDown`, atau handler Escape. Grep `aria-current|role="dialog"|aria-modal|onKeyDown|Escape` di `resources/js` hanya menemukan 1 kecocokan, dan itu di `Admin/AiChat.tsx:821`.
- **Why**: dialog yang hanya bisa ditutup dengan klik tetikus adalah kontrol setengah jadi (R-26), dan pengguna keyboard terjebak di konten di belakang overlay tanpa indikator fokus yang jelas (R-32). `Settings/Index.tsx:193-195` bahkan tidak punya tombol `✕` sama sekali, jadi satu-satunya jalan keluar adalah `Batal` di bawah.
- **Fix**: satu komponen `Modal` bersama (lihat TEN-14) dengan `role="dialog" aria-modal="true"`, `useEffect` yang mendengarkan `keydown` → `Escape` menutup, fokus awal ke input pertama, dan `focus-visible:ring-2 focus-visible:ring-[#f6821f]/50` pada tombol tutup. Tambahkan tombol `✕` yang hilang di Settings.

#### TEN-08 — Nilai `null` dirender sebagai `0` pada meter Dashboard
- **Severity**: High
- **Rule**: R-17, R-38
- **Lokasi**: `resources/js/pages/Dashboard.tsx:240`, `:248`, `:254`, `:260`
- **Tell**: `value={Number((usage.totals.cpu ?? 0).toFixed(2))}`, `value={usage.totals.memoryMb ?? 0}`, `value={usage.totals.volumeMb ?? 0}`, `value={usage.totals.databaseMb ?? 0}`, sementara panelnya berjudul "Pemakaian terakhir dari Node Agent" (`:235`).
- **Why**: `?? 0` mengubah "belum diukur" menjadi klaim "pemakaian 0 dari 4 vCPU" — angka palsu yang terlihat sah, tepat pola yang dilarang R-17/R-38. Halaman Usage sudah benar untuk kasus yang sama (`usage.services ... cpuUsage ?? '—'`, `Usage/Index.tsx:210`), jadi dua halaman menyatakan fakta berbeda tentang data yang sama.
- **Fix**: bila `null`, render `—` (ganti em dash dengan `"Tidak tersedia"` karena R-02) dan sembunyikan bar: `{usage.totals.cpu === null ? <p className="text-[11.5px] text-zinc-400">Belum diukur</p> : <Meter ... />}`. Jangan pakai `?? 0` untuk nilai pengukuran.

#### TEN-09 — Batas kuota ditulis ulang sebagai literal di UI
- **Severity**: Medium
- **Rule**: R-31, R-17
- **Lokasi**: `resources/js/pages/Projects/Index.tsx:28`, `:42`, `resources/js/pages/Projects/Show.tsx:238`, `:289`
- **Tell**: `export const projectsPerOrganization = 3;`, `const atLimit = projects.length >= projectsPerOrganization;`, `{services.length} / 2 Service`, `1 / 1 Database`.
- **Why**: `3`, `2`, `1` adalah kebijakan backend yang di-hardcode di JSX. Dashboard membaca angka yang sama dari `usage.limits.projectsPerOrganization` (`Dashboard.tsx:148`) dan Settings/Usage dari `limits`, jadi ketika admin menaikkan kuota, halaman Project tetap menampilkan "3 / 3 Project" dan mematikan tombol (`disabled={atLimit}`). Ini angka yang salah, bukan sekadar duplikasi.
- **Fix**: teruskan `limits` dari handler (pola yang sudah ada di halaman Usage/Settings) atau pakai `projects.length` + `can_create` dari server; hapus tiga literal. Kalau prop belum ada, tampilkan tanpa penyebut (`{services.length} Service`) daripada menyebut batas palsu.

#### TEN-10 — Tidak ada loading state untuk konten halaman
- **Severity**: Medium
- **Rule**: R-27
- **Lokasi**: `resources/js/app.tsx:6`, `resources/js/pages/AiAgent/Index.tsx:482`
- **Tell**: satu-satunya indikator muat adalah `progress: { color: '#F53003' }`; satu-satunya teks muat di seluruh scope adalah `Memuat diff…` (`AiAgent/Index.tsx:482`).
- **Why**: R-27 meminta tiga state. Empty dan error sebagian sudah ada (lihat TEN-12), tetapi state "sedang memuat" tidak: Inertia mengganti halaman utuh, sehingga tabel/daftar berkedip dari kosong ke terisi tanpa pernah menyatakan apa yang dimuat.
- **Fix**: untuk daftar yang dirender server, cukup andalkan kunjungan Inertia (tidak perlu skeleton). Untuk panel yang memuat sendiri (diff, status agent, log lewat `LogStream`), pakai baris skeleton yang meniru tinggi baris: `<div className="h-3 w-40 rounded bg-white/[0.06]" />` + teks `Memuat perubahan…`, bukan `Memuat diff…` yang tidak menyebut objeknya.

#### TEN-11 — Kartu statistik keempat mengulang isi kartu kedua
- **Severity**: Medium
- **Rule**: R-14, C-3
- **Lokasi**: `resources/js/pages/Dashboard.tsx:151-155`, `:161-169`
- **Tell**: kartu "Service" = `value={`${usage.counts.services.used} / ${serviceLimit}`}` dengan `hint={`${runningServices} berjalan`}`, lalu kartu "Service berjalan" = `value={String(runningServices)}` dengan hint `Semua Service aktif` / `Ada Service berhenti`.
- **Why**: empat kartu identik, tetapi dua di antaranya menjawab pertanyaan yang sama; hierarki "apa yang harus saya lakukan" hilang karena semua kartu berbobot sama. Pola "empat stat card" adalah template dashboard default; di sini satu sel bahkan tidak membawa angka baru.
- **Fix**: tiga kartu: Project, Service (`x / y`, hint `n berjalan`), Database. Pindahkan status "Ada Service berhenti" menjadi baris status di panel Deployment terakhir, tempat pengguna bisa langsung bertindak.

#### TEN-12 — Enam varian empty state untuk satu peran
- **Severity**: Medium
- **Rule**: R-27, R-31
- **Lokasi**: `resources/js/pages/Dashboard.tsx:185`, `resources/js/pages/Dashboard.tsx:285`, `resources/js/pages/Projects/Index.tsx:87`, `resources/js/pages/Services/Index.tsx:69`, `resources/js/pages/Domains/Index.tsx:141`, `resources/js/pages/EnvironmentVariables/Index.tsx:112`, `resources/js/pages/Backups/Index.tsx:116`
- **Tell**: `px-5 py-10 text-center` (Dashboard), `px-6 py-12` + `text-[14px]` (Dashboard Project), `px-8 py-16` + `text-[16px]` (Projects), `px-6 py-14` + `text-[15px]` (Services/Domains), `px-6 py-12` tanpa heading (Env), `<p className="px-5 py-10 ...">` tanpa kartu (Backups).
- **Why**: isinya sudah bagus (menyebut sebab + langkah berikutnya), tetapi enam padding dan empat ukuran judul membuat halaman kosong terasa seperti enam produk. Empty state adalah layar pertama pengguna baru, jadi justru yang paling perlu satu suara.
- **Fix**: satu pola: `rounded-xl border border-white/10 bg-white/[0.02] px-6 py-14 text-center`, `<h2 className="text-[15px] font-medium text-zinc-100">`, `<p className="mx-auto mt-1.5 max-w-md text-[12.5px] text-zinc-500">`, aksi `mt-5`. Backup/Env tetap memakai pola ini di dalam panel yang sudah ada, dengan `py-10`.

#### TEN-13 — Meter Database memakai penyebut karangan
- **Severity**: Medium
- **Rule**: R-17
- **Lokasi**: `resources/js/pages/Usage/Index.tsx:138-143`
- **Tell**: `<Card label="Database" value={`${usage.counts.databases}`} used={usage.counts.databases} limit={usage.counts.databases + 1} />`
- **Why**: `+ 1` ada supaya bar tidak pernah penuh. Itu menciptakan skala yang tidak pernah diumumkan ke pengguna: bar 50% berarti "3 dari 6" padahal label hanya "3". Chart tanpa pertanyaan nyata (dan angka tanpa sumber) adalah pola yang diminta dihapus.
- **Fix**: pakai batas yang benar `limits.projectsPerOrganization * limits.databasesPerProject` (sudah dipakai `Settings/Index.tsx:162`) atau hapus `Meter` untuk kartu Database dan tampilkan angka saja.

#### TEN-14 — Modal, Field, dan ModalFooter disalin ke banyak file
- **Severity**: Low
- **Rule**: R-31
- **Lokasi**: `resources/js/pages/Projects/Show.tsx:785`, `:795`, `:816`, `resources/js/pages/EnvironmentVariables/Index.tsx:277`, `:287`, `:308`
- **Tell**: `Field`, `Modal`, `ModalFooter` didefinisikan ulang dengan isi hampir identik di dua file; empat file lain menulis markup modal langsung. Perbedaannya: `max-w-md` (`Projects/Index.tsx:145`) vs `max-w-lg` (lima lainnya), `fieldset` label `text-[12px]` di satu tempat dan `text-[11.5px]` di tempat lain (`Projects/Show.tsx:191`).
- **Why**: drift ini bukan hipotetis, ia sudah terjadi (lebar modal, label, tombol tutup). Selama markup disalin, setiap perbaikan aksesibilitas harus dikerjakan 6 kali.
- **Fix**: satu `resources/js/components/modal.tsx` berisi `Modal`/`ModalFooter`/`Field` dengan `className` yang sekarang paling umum dipakai (`max-w-lg`, `bg-[#101214]`, `✕` + `aria-label`). Ini string kelas di TS, bukan CSS baru.

---

### Typography

#### TEN-15 — Tidak ada skala tipe; 15 ukuran arbitrer dan tiga gaya `h2`
- **Severity**: Medium
- **Rule**: R-06
- **Lokasi**: `resources/js/pages/AiAgent/Index.tsx:317`, `resources/js/pages/Dashboard.tsx:76`, `resources/js/pages/Services/Show.tsx:166`, `resources/js/pages/Domains/Index.tsx:85`, `resources/js/pages/Dashboard.tsx:175`
- **Tell**: ukuran yang dipakai di scope: `text-[9.5px]`, `[10px]`, `[10.5px]`, `[11px]`, `[11.5px]`, `[12px]`, `[12.5px]`, `[13px]`, `[13.5px]`, `[14px]`, `[15px]`, `[16px]`, `[20px]`, `[22px]`, `[24px]`. Tiga perlakuan `h2` untuk level yang sama:
  - `text-[13px] font-semibold tracking-wide text-zinc-300 uppercase` (`Services/Show.tsx:166`, `Settings/Index.tsx:78`, `Usage/Index.tsx:147`)
  - `text-[13px] font-semibold text-zinc-300` (`Domains/Index.tsx:85`, `Members/Index.tsx:67`)
  - `text-[13.5px] font-medium text-zinc-200` (`Dashboard.tsx:175`, `:234`)
- **Why**: 15 langkah setengah piksel tidak bisa dihafal dan membuat kepadatan halaman berubah tanpa alasan; `9.5px` di badge status AiAgent (`rounded border px-1 py-0.5 text-[9.5px]`) sudah di bawah ambang nyaman baca. Uppercase + `tracking-wide` pada semua label seksi juga pola "eyebrow" yang R-06 minta dipertanyakan; di sini masih bisa dibela karena ini dashboard padat, tetapi tidak konsisten dengan halaman yang memakai `h2` biasa.
- **Fix**: kunci 6 langkah: 11 (meta), 12 (label), 13 (body/table), 15 (card title), 20 (stat), 24 (h1). `text-[9.5px]`/`[10px]`/`[10.5px]` → `text-[11px]`; `[13.5px]` → `[13px]` atau `[14px]`. Pilih **satu** gaya `h2` (usul: `text-[13px] font-semibold text-zinc-300`, tanpa uppercase) dan pakai di semua seksi.

---

### Motion

Tidak ada temuan. Semua interaksi hanya `transition` hover/focus (mis. `transition hover:bg-white/[0.03]` di `Dashboard.tsx:204`), tidak ada `animate-*`, `@keyframes`, atau library motion di scope ini (grep `animate-|@keyframes|framer-motion` hanya menemukan `Admin/AiChat.tsx`, di luar scope), dan animasi terrain mematuhi `prefers-reduced-motion` (`resources/js/welcome/terrain.ts:25`, `:32`). Ini sesuai MOTION 1 dan R-19.

---

### Performance / Web Vitals

#### TEN-16 — Gambar tanpa dimensi + utility yang tidak ada di halaman Welcome
- **Severity**: Low
- **Rule**: R-40
- **Lokasi**: `resources/js/pages/Welcome.tsx:19-24`, `:28`, `resources/css/app.css:9-14`
- **Tell**: `<img src={laravel} alt="Laravel" title={...} className="h-6 w-auto opacity-65" />` tanpa `width`/`height`, dan tautan `font-medium text-zinc-450 underline ...`.
- **Why**: `h-6 w-auto` baru tahu lebarnya setelah SVG diunduh, jadi ada pergeseran kecil pada tata letak footer (R-40 meminta dimensi intrinsik). `text-zinc-450` **tidak ada** di skala Tailwind v4 dan tidak didefinisikan di `@theme` (`app.css` hanya menyetel `--font-sans`/`--font-serif`), jadi kelas itu tidak pernah dibuat dan warna tautan jatuh ke `text-[#706f6c]` warisan induk, bukan abu yang dimaksud.
- **Fix**: `<img width={96} height={24} ...>` (atau `className="h-6 w-auto"` + `width`/`height` intrinsik SVG), dan `text-zinc-450` → `text-zinc-500`. Catatan: handler `welcome::show` ada di `src/http/handlers/welcome.rs` tetapi tidak dipanggil dari `src/routes/`, jadi halaman ini kemungkinan tidak terjangkau; kalau memang arsip, hapus saja filenya.

#### TEN-17 — Stylesheet font pihak ketiga memblokir render di `<head>`
- **Severity**: Low
- **Rule**: R-40, WEB-BASELINE
- **Lokasi**: `resources/views/app.html:6-7`
- **Tell**: `<link rel="preconnect" href="https://fonts.bunny.net">` lalu `<link rel="stylesheet" href="https://fonts.bunny.net/css?family=instrument-sans:...">` tanpa `media="print" onload` atau preload, dan tanpa SRI.
- **Why**: font eksternal yang diminta sebagai stylesheet render-blocking menunda paint pertama di jaringan lambat, dan sumber daya CDN tanpa SRI adalah baseline yang belum dipenuhi. Ini bukan temuan visual, tetapi biayanya dibayar di setiap halaman.
- **Fix**: `rel="preload" as="style"` + `onload="this.rel='stylesheet'"` (atau self-host woff2 karena hanya dua keluarga), dan tambahkan `font-display` yang dijamin oleh CSS bunny (`&display=swap`).

---

### Copy / Content

#### TEN-18 — Em dash di teks UI
- **Severity**: High
- **Rule**: R-02
- **Lokasi**: `resources/js/pages/Dashboard.tsx:69`, `resources/js/pages/Deployments/Show.tsx:52`, `:63`, `:191`, `:194`, `resources/js/pages/Backups/Index.tsx:58`, `resources/js/pages/Domains/Index.tsx:246`, `resources/js/pages/Services/Show.tsx:181`, `resources/js/pages/Usage/Index.tsx:210`, `:211`, `:239`, `resources/js/pages/AiAgent/Index.tsx:80`
- **Tell**: `if (!value) return '—';` (`Dashboard.tsx:69`, `Backups/Index.tsx:58`, `Deployments/Show.tsx:52`), `{service.healthPath ?? '—'}` (`Services/Show.tsx:181`), `CPU {service.cpuUsage ?? '—'}/{service.cpuLimit}` (`Usage/Index.tsx:210`), `{value ?? '—'}` (`Domains/Index.tsx:246`), `deployment.commitSha ?? '—'` (`Deployments/Show.tsx:191`).
- **Why**: R-02 melarang karakter em dash di teks yang ditulis agen, tanpa pengecualian untuk placeholder data. Sebelas kemunculan berarti karakter ini adalah keputusan default, bukan kecelakaan.
- **Fix**: ganti dengan teks yang menyatakan arti: `'Belum ada'` untuk waktu kosong, `'Tidak diisi'` untuk `healthPath`, `'N/A'`/`'-'` untuk sel tabel. Untuk `Usage`, lebih baik `Belum diukur` (dan lihat TEN-08).

#### TEN-19 — `<html lang="en">` untuk seluruh UI berbahasa Indonesia
- **Severity**: Medium
- **Rule**: R-39
- **Lokasi**: `resources/views/app.html:2`
- **Tell**: `<html lang="en">` sementara semua judul, label, dan pesan error berbahasa Indonesia (`"Ringkasan"`, `"Belum ada Project"`, `"Batas Project tercapai"`).
- **Why**: pembaca layar akan melafalkan teks Indonesia dengan aturan fonetik Inggris, dan mesin terjemahan menawarkan bahasa yang salah. Ini satu atribut yang menentukan aksesibilitas seluruh dokumen.
- **Fix**: `lang="id"` di `app.html:2` (dan `lang` yang sama pada halaman undangan/Auth bila dirender terpisah).

#### TEN-20 — Label status berbahasa Inggris bercampur dengan kalimat Indonesia
- **Severity**: Medium
- **Rule**: R-16
- **Lokasi**: `resources/js/pages/Dashboard.tsx:61-62`, `resources/js/pages/Services/Show.tsx:74-81`, `resources/js/pages/Deployments/Show.tsx:33-40`
- **Tell**: `building: 'Building'`, `deploying: 'Deploying'` (Dashboard) vs `building: 'Build'`, `deploying: 'Deploy'`, `running: 'Live'` (Deployments) vs `running: 'Berjalan'` di peta `statusLabel` yang sama (`Services/Show.tsx:65-72`). Satu halaman memakai dua istilah untuk status yang sama.
- **Why**: UI lainnya konsisten Indonesia ("Menunggu", "Berjalan", "Gagal"), jadi istilah Inggris di tengah tabel status terbaca sebagai sisa scaffold, dan "Building"/"Build"/"Deploying"/"Deploy"/"Live" lima istilah untuk dua keadaan.
- **Fix**: satu peta bersama: `queued: 'Antre'`, `building: 'Membangun'`, `deploying: 'Menerapkan'`, `running: 'Berjalan'`, `failed: 'Gagal'`, `cancelled: 'Dibatalkan'`. Hapus empat salinan peta.

#### TEN-21 — Input pencarian tanpa label, tombol submit di dalam `<label>`, "tabel" tanpa semantik tabel
- **Severity**: High
- **Rule**: R-39
- **Lokasi**: `resources/js/pages/Projects/Index.tsx:76-82`, `resources/js/pages/Services/Show.tsx:209-224`, `resources/js/pages/Databases/Index.tsx:83-115`, `resources/js/pages/Backups/Index.tsx:108-155`
- **Tell**:
  - `<input type="search" value={search} ... placeholder="Cari Project" className="h-[34px] w-[240px] ..." />` tanpa `<label>` maupun `aria-label`.
  - `<label className="flex items-center gap-2.5 ...">` membungkus checkbox **dan** `<button type="submit">Simpan</button>` di dalamnya.
  - Daftar Database/Backup berupa `div` ber-`grid` dengan header `span`, tanpa `<table>`/`<th scope>`.
- **Why**: R-39 meminta setiap field punya label terlihat dan setiap kontrol punya nama aksesibel; placeholder hilang saat diketik dan tidak dibacakan sebagai label. Tombol di dalam label adalah elemen interaktif bersarang (HTML tidak valid, klik label memicu checkbox). `div` grid tidak memberi hubungan header-sel, jadi pembaca layar membacakan angka tanpa konteks kolom.
- **Fix**: bungkus pencarian dengan `<label className="sr-only" htmlFor="project-search">Cari Project</label>` + `id`, atau label terlihat di atas input. Pindahkan tombol `Simpan` keluar dari `<label>` (`<div className="flex items-center gap-2.5"><label ...>...</label><button ...>`). Untuk dua daftar itu, pakai `<table className="w-full">` dengan `<thead>`/`<th scope="col">` dan `<tbody>`, lalu pindahkan utility grid ke `tr`/`td` bila perlu; kalau tidak, setidaknya `role="table"`/`role="row"`/`role="cell"` konsisten.

#### TEN-22 — Jargon roadmap internal bocor ke deskripsi halaman
- **Severity**: Low
- **Rule**: R-16, C-5
- **Lokasi**: `resources/js/pages/Usage/Index.tsx:122`
- **Tell**: `'Hitungan langsung dari basis data; angka CPU/RAM menunggu Node Agent (Fase 3)'`
- **Why**: "Fase 3" adalah penanda rencana internal, bukan informasi yang bisa ditindaklanjuti pengguna. Ia mengundang pertanyaan "kapan fase 3?" dan membuat produk terbaca belum selesai, padahal pesan yang dibutuhkan hanya "angka CPU/RAM belum tersedia".
- **Fix**: `'Hitungan langsung dari basis data. Angka CPU/RAM belum tersedia.'` Status kesiapan boleh muncul sebagai label kecil `Belum diukur` di dekat meternya, bukan nomor fase.

#### TEN-23 — Kontrol AiAgent tanpa nama aksesibel dan tanpa semantik tab
- **Severity**: Low
- **Rule**: R-39, R-32
- **Lokasi**: `resources/js/pages/AiAgent/Index.tsx:326-333`, `:392-414`
- **Tell**: tombol hapus sesi `<button ... className="text-[11px] text-zinc-600 transition hover:text-red-400" title="Hapus sesi">×</button>` (hanya `title`), dan dua tombol `Chat`/`Perubahan` dengan gaya aktif kondisional `tab === 'chat' ? 'bg-white/10 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'` tanpa `role="tab"`/`aria-selected`.
- **Why**: ikon `×` 11 px tanpa `aria-label` sulit ditemukan pembaca layar dan mudah salah klik; pasangan tab tanpa `aria-selected` tidak mengumumkan panel mana yang aktif. Status aktif juga hanya warna (R-39: bukan warna saja).
- **Fix**: `aria-label="Hapus sesi"` (dan `aria-hidden` pada `×`), ukuran target `p-1.5` minimal; untuk tab: `role="tablist"` pada wadah, `role="tab" aria-selected={tab === 'chat'}` pada tombol, dan tambahkan penanda bentuk `border-b-2 border-[#f6821f]` agar aktif tidak bergantung warna saja.

#### TEN-24 — Indikator fokus tenant lebih lemah daripada halaman Auth
- **Severity**: Low
- **Rule**: R-32
- **Lokasi**: `resources/js/pages/Projects/Show.tsx:783`, `resources/js/pages/Domains/Index.tsx:53`, `resources/js/pages/EnvironmentVariables/Index.tsx:275`, `resources/js/pages/Auth/Login.tsx:54`
- **Tell**: tenant: `outline-none transition focus:border-[#f6821f]`; Auth: `outline-none ... focus:border-[#f6821f]/70 focus:ring-4 focus:ring-[#f6821f]/10`.
- **Why**: `outline-none` tanpa cincin fokus diganti hanya oleh perubahan warna border 1 px, yang nyaris tidak terlihat di layar redup dan saat keyboard-only. Halaman Auth sudah punya pola yang benar, jadi ini regresi konsistensi, bukan kekurangan desain.
- **Fix**: samakan dengan Auth: `focus:border-[#f6821f]/70 focus:ring-2 focus:ring-[#f6821f]/15` pada `inputClass` bersama (TEN-14).

#### TEN-25 — Header tabel Backup punya 5 label untuk 6 kolom
- **Severity**: Low
- **Rule**: R-31
- **Lokasi**: `resources/js/pages/Backups/Index.tsx:108-114`
- **Tell**: `grid-cols-[1fr_150px_130px_110px_170px_90px]` dengan lima `span`: Target, Project, Status, Ukuran, Dibuat; kolom 90 px (tombol `Pulihkan`, `:144-152`) tidak punya judul.
- **Why**: kolom aksi tanpa header membuat baris terlihat bergeser dari header, dan pembaca mengira "Dibuat" berada di atas tombol. Ini detail kecil yang membuat tabel padat terasa tidak dirawat.
- **Fix**: tambahkan `<span className="text-right">Aksi</span>` sebagai anak keenam (dan `justify-self-end` pada tombol), atau hapus kolom 90 px dan letakkan `Pulihkan` di dalam sel "Dibuat" sebagai baris kedua.

---

## Inkonsistensi Lintas Halaman

| Elemen | Varian A | Varian B | Varian C |
|---|---|---|---|
| Tombol primer | `min-h-[34px] ... px-3.5 py-2 text-[13px] ... hover:bg-[#f9a45c]` — `Dashboard.tsx:137`, `Projects/Index.tsx:65` | `rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] ... text-[#07130d]` — `Projects/Show.tsx:163`, `EnvironmentVariables/Index.tsx:81`, `Members/Index.tsx:108` | `... px-3 py-1.5 text-[12px] font-medium text-black hover:bg-[#ff9a45]` — `Services/Show.tsx:246`; `h-[32px] w-full ... text-[12px]` — `AiAgent/Index.tsx:369`; `bg-amber-500` — `Backups/Index.tsx:239` |
| Tombol sekunder | `border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 ... hover:text-white` — `Services/Show.tsx:557`, `Domains/Index.tsx:183`, `Deployments/Show.tsx:133` | `px-3 py-1.5 text-[12px] text-zinc-400 ... hover:text-zinc-200` — `Projects/Show.tsx:388` | `px-2.5 py-1 text-[11.5px] text-zinc-400` — `Projects/Show.tsx:513`, `EnvironmentVariables/Index.tsx:132`, `Members/Index.tsx:141` |
| Permukaan panel | `rounded-xl border border-white/10 bg-white/[0.02]` — `Dashboard.tsx:173`, `Backups/Index.tsx:107`, `Domains/Index.tsx:84` | `rounded-lg border border-white/10 bg-white/[0.02]` — `AiAgent/Index.tsx:272`, `:283`, `:340`, `:376` | `rounded-lg border border-white/10 bg-black/20 px-3 py-2.5` — `Settings/Index.tsx:249`; `rounded-md ... bg-black/20` — `Services/Show.tsx:394` |
| Kartu statistik | `px-4 py-3.5`, nilai `text-[22px]`, label `text-[11.5px] tracking-wide ... uppercase` — `Dashboard.tsx:75-77` | `p-4`, nilai `text-[20px]`, label uppercase, + meter — `Usage/Index.tsx:255-257` | `px-4 py-3`, nilai `text-[20px]`, label tanpa uppercase — `Backups/Index.tsx:256-258` |
| Meter progress | `h-1.5 ... bg-white/[0.06]`, ambang 90/70 — `Dashboard.tsx:85`, `:95` | `h-1.5 ... bg-white/[0.06]`, ambang 100/75 — `Usage/Index.tsx:81-83` | `h-1 ... bg-white/10`, selalu `bg-[#f6821f]` — `Settings/Index.tsx:256-257` |
| Peta status | `building: 'Building'`, `queued: 'Menunggu'`, dot `bg-zinc-400` — `Dashboard.tsx:59-66` | `building: 'Build'`, `running: 'Live'`, queued dot `bg-zinc-500` — `Deployments/Show.tsx:33-49` | `running: 'Berjalan'` (peta kedua di file yang sama) — `Services/Show.tsx:65-81`; salinan lain `Services/Index.tsx:27-43`, `Projects/Show.tsx:81-97` |
| Empty state | `px-5 py-10 text-center` — `Dashboard.tsx:185` | `px-8 py-16` + `text-[16px]` — `Projects/Index.tsx:87` | `px-6 py-14` + `text-[15px]` — `Services/Index.tsx:69`, `Domains/Index.tsx:141`; `px-6 py-12` tanpa heading — `EnvironmentVariables/Index.tsx:112`; `<p>` saja — `Backups/Index.tsx:116` |
| Judul seksi `h2` | `text-[13px] font-semibold tracking-wide text-zinc-300 uppercase` — `Services/Show.tsx:166`, `Settings/Index.tsx:78`, `Usage/Index.tsx:147` | `text-[13px] font-semibold text-zinc-300` — `Domains/Index.tsx:85`, `Members/Index.tsx:67` | `text-[13.5px] font-medium text-zinc-200` — `Dashboard.tsx:175`, `:234`, `:271` |
| Breadcrumb | `mb-4 ... text-[12px] text-zinc-500` — `Projects/Show.tsx:171` | `mb-5 ...` — `Services/Show.tsx:152` | `mb-5 ...` — `Deployments/Show.tsx:164`; `mb-4 ...` — `EnvironmentVariables/Index.tsx:88` (empat salinan) |
| Input | `inputClass` `h-[36px] ... px-2.5` — `Projects/Show.tsx:782`, `Domains/Index.tsx:52`, `EnvironmentVariables/Index.tsx:274` | `h-[36px] ... px-3` — `Settings/Index.tsx:24` | `h-[38px]` modal create — `Projects/Index.tsx:176`; `h-[34px]` — `AiAgent/Index.tsx:48`, `Projects/Show.tsx:197`; `h-[30px]` — `Members/Index.tsx:200` |
| Modal | `max-w-md`, tombol `✕` — `Projects/Index.tsx:145-155` | `max-w-lg`, tombol `✕` — `Projects/Show.tsx:798`, `Backups/Index.tsx:191` | `max-w-lg`, **tanpa** tombol `✕` — `Settings/Index.tsx:192-195` |
| Badge status | pil terisi + tanpa border — `Dashboard.tsx:318` | dot 1.5 — `Databases/Index.tsx:106`; dot 2 — `Services/Index.tsx:90` | pil berbingkai + dot — `Services/Show.tsx:136`; kotak `rounded` — `Organizations/Index.tsx:56`; pil berbingkai — `Members/Index.tsx:216` |

---

## Prioritas Perbaikan

1. **TEN-05 + TEN-08 (shell + Escape)** — desain ulang `console-shell` (nav mobile, `aria-current`) dan satu `Modal` bersama. Dampak tertinggi karena menyentuh setiap halaman; usaha sedang, satu file masing-masing.
2. **TEN-21 (semantik form/tabel)** — label pencarian, tombol keluar dari `<label>`, `<table>` untuk Database/Backup. Hard Gate R-39, usaha kecil.
3. **TEN-06 (tabel terpotong)** — kartu bertumpuk di bawah `md` untuk Database/Backup. Satu kelas per baris.
4. **TEN-01 (kontras)** — `zinc-600`/`zinc-500` → `zinc-400` pada teks < 14 px. Sapuan mekanis, tanpa risiko tata letak.
5. **TEN-18 (em dash)** — 11 placeholder diganti teks Indonesia. Sapuan mekanis.
6. **TEN-08 (null → 0)** — meter Dashboard menyatakan "Belum diukur" alih-alih 0.
7. **TEN-09 + TEN-13 (angka kuota)** — buang literal `3`/`2`/`1` dan `databases + 1`; angka dari server.
8. **Inkonsistensi tombol + kartu** — satukan tombol primer/sekunder dan `Stat` (TEN-04, TEN-11, tabel konsistensi). Menghapus sebagian besar drift yang tersisa.
9. **TEN-20 + TEN-19 (bahasa)** — satu peta status Indonesia, `lang="id"`.
10. **TEN-15 (skala tipe)** — kunci 6 langkah dan satu gaya `h2`.

---

## Yang sudah benar

1. **Satu aksen, dipakai hanya untuk aksi utama** — `bg-[#f6821f]` muncul pada tombol aksi, indikator meter, dan tautan eksternal saja (`Dashboard.tsx:137`, `Dashboard.tsx:85`, `Services/Show.tsx:191`); merah keluarga `red-500` khusus destruktif (`Projects/Show.tsx:548`, `Services/Show.tsx:455`). Tidak ada gradien, glow, atau orb di seluruh scope.
2. **Sistem permukaan dan elevasi konsisten** — panel `rounded-xl border border-white/10 bg-white/[0.02]` di 10+ halaman, `shadow-2xl` hanya pada modal (`Projects/Show.tsx:798`, `Backups/Index.tsx:191`), jadi bayangan benar-benar menandai elevasi (R-12 lolos).
3. **Angka berasal dari data nyata, tanpa delta karangan** — kartu Dashboard memakai `usage.counts.*` dan `usage.totals.*`; jumlah Backup dihitung dari baris (`Backups/Index.tsx:93-98`); tidak ada "10K+ pengguna" atau tren "+12%" fiktif (R-17/R-18/C-5 lolos).
4. **Empty state menyebut sebab dan langkah berikutnya** — `Dashboard.tsx:186-189` ("Belum ada Deployment ... Buat Service lalu jalankan deploy pertama"), `Services/Index.tsx:70-73`, `Databases/Index.tsx:67-73`. Bukan "No data available".
5. **Struktur dokumen dan heading benar** — satu `<h1>` per halaman di `console-shell.tsx:120`, `<main>` sebagai landmark (`:117`), `h2` untuk seksi dan `h3` untuk kartu tanpa lompatan level.
6. **Motion tenang dan menghormati preferensi pengguna** — hanya `transition` hover; terrain memakai `reducedMotion ? 0 : time.time` (`welcome/terrain.ts:25`, `:32`); tidak ada loop tanpa henti.

---

## Catatan

- **Dial tidak pernah dinyatakan (R-31/Block 3).** Tidak ada `DESIGN.md` untuk tenant console dan tidak ada catatan dial. Pembacaan yang jujur untuk produk ini: *dense ops console untuk operator infrastruktur, dark-first, dial ENERGY 1 / RHYTHM 1 / MOTION 1*. Rekomendasi: tulis satu baris itu di `DESIGN.md` (atau komentar di `console-shell.tsx`) supaya kepadatan dan uniformitas jadi keputusan, bukan default.
- **Dark default dibenarkan (R-21).** Ini console infrastruktur dengan log, diff, dan status container; tidak ada theme toggle sehingga R-34 tidak berlaku. Tetap dicatat bahwa `Invitations/Show.tsx:28` dan `AbuseReport.tsx:14` memakai near-black berbeda dari shell (TEN-02).
- **Kartu per-Domain dibenarkan (R-14).** `Domains/Index.tsx:149-233` memakai `space-y-4` kartu, bukan baris tabel, karena tiap item membawa tabel DNS tiga baris. Variasi bentuk di sini mencerminkan isi, bukan template.
- **Transcript AiAgent bukan "fake terminal" (R-06).** `pre` di `AiAgent/Index.tsx:449` dan `:490` berisi event dan diff nyata dari runtime, bukan kosmetik prompt.
- **Tabel `div`-grid adalah satu pola yang dipakai konsisten** (`Databases`, `Backups`), jadi ini keputusan komponen, bukan kecelakaan; masalahnya semantik (TEN-21) dan responsif (TEN-06), bukan estetika.
- **`Admin/*` di luar scope.** Em dash dan `animate-pulse` juga ada di `Admin/AiChat.tsx:254`, `Admin/AbuseReports.tsx:158`, `admin-shell.tsx:32`; temuan itu tidak dihitung di sini karena halaman admin punya audit sendiri.
- **Tidak ada temuan untuk** glassmorphism berlebih (hanya `backdrop-blur` pada header, `console-shell.tsx:64`), bento grid, fake terminal, testimonial, FAQ, pricing, atau ilustrasi generik. Pola-pola itu memang tidak ada di halaman tenant.
