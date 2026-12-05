# Audit Anti-Slop — Admin Pages

Audit statis (bukan browser run) atas 16 halaman `resources/js/pages/Admin/**`, 5 file `resources/js/components/**`, `resources/css/app.css`, dan shell `resources/js/app.tsx`. Rasio kontras dihitung dari nilai hex utility Tailwind (zinc-500 `#71717a`, zinc-600 `#52525b` di atas `#08090a` dan `#0e0f10`), bukan sampling piksel browser; klaim layout mobile berasal dari inspeksi kelas, bukan screenshot. **Skor: 8 High / 7 Medium / 4 Low (19 temuan).** Dua tema sistemik mendominasi: (1) teks sekunder 10–13px memakai `text-zinc-500`/`text-zinc-600` yang gagal WCAG AA (3.97–4.12:1 dan 2.48–2.58:1), dan (2) lapisan aksesibilitas kontrol hampir kosong: tidak ada `aria-*` sama sekali di 21 file, tidak ada `cursor-pointer`, tidak ada label untuk 6 field, dan tombol primer tanpa state hover. Selebihnya shell admin sudah benar secara struktur (semua rute nav nyata, tidak ada data karangan, tidak ada gradient/glow/shadow).

## Temuan

### Visual & Color

#### ADM-01 — Teks sekunder gagal kontras WCAG AA (sistemik)
- **Severity:** High
- **Kepatuhan rule:** R-25
- **Lokasi:** `resources/js/components/admin-ui.tsx:64`, `:42`; `resources/js/components/admin-shell.tsx:79`, `:126`; `resources/js/pages/Admin/Traces.tsx:27`; `resources/js/pages/Admin/AiChat.tsx:609`, `:691`; `resources/js/pages/Admin/Logs.tsx:34`; `resources/js/pages/Admin/AbuseReports.tsx:104`
- **Tell:** 49 pemakaian `text-zinc-500` dan 13 pemakaian `text-zinc-600` pada ukuran 10–13px. Contoh literal: `text-[10.5px] font-medium tracking-wide text-zinc-500 uppercase` (Th), `text-[13px] text-zinc-500` (deskripsi halaman), `text-[10px] text-zinc-600` (timestamp percakapan), `placeholder:text-zinc-600` (input cari), `cursor-pointer text-[11px] text-zinc-600` (summary "Detail").
- **Why:** zinc-500 = 4.12:1 di halaman dan 3.97:1 di kartu; zinc-600 = 2.58:1 dan 2.48:1. Ambang normal text 4.5:1. Ini bukan "abu-abu tipis yang masih terbaca": header tabel, timestamp, dan email user adalah informasi operasional yang dibaca terus-menerus.
- **Fix:** naikkan teks sekunder ke `text-zinc-400` (7.78:1 di halaman, 7.49:1 di kartu), placeholder ke `placeholder:text-zinc-400`. Sisakan `text-zinc-500` hanya untuk ikon/garis non-teks, dan `text-zinc-600` hanya untuk elemen disabled. Tidak perlu ubah ukuran font.

#### ADM-02 — `backdrop-blur` pada header yang 95% opak (tanpa efek, tetap bayar biaya compositing)
- **Severity:** Medium
- **Kepatuhan rule:** R-10, R-31
- **Lokasi:** `resources/js/components/admin-shell.tsx:62`; `resources/js/components/console-shell.tsx:64`
- **Tell:** `sticky top-0 z-30 border-b border-white/10 bg-[#08090a]/95 backdrop-blur`
- **Why:** latar belakang hanya 5% transparan dan warnanya sama dengan halaman, sehingga blur yang terlihat nyaris nol, sementara `backdrop-filter` memaksa layer compositing di header yang sticky di setiap halaman. Teknik dipakai tanpa tujuan yang bisa ditulis satu baris.
- **Fix:** hapus `backdrop-blur` (pertahankan `bg-[#08090a]/95`), atau jika ingin efek kaca, turunkan ke `bg-[#08090a]/80` supaya blur punya alasan. Tailwind-only, satu kelas per shell.

#### ADM-03 — Aksen oranye tersebar sampai berhenti menandai aksi
- **Severity:** Low
- **Kepatuhan rule:** R-29 (core: one deliberate accent)
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:783` (`bg-[#f6821f]/15` gelembung pesan user), `:227` (progress budget), `resources/js/pages/Admin/Traces.tsx:28` (`text-[#f9a45c]` nama service), `resources/js/pages/Admin/Users.tsx:43` (`bg-[#f6821f]/10 ... text-[#f9a45c]` badge peran), `resources/js/components/admin-shell.tsx:115` (hover link "Dashboard saya"), `resources/js/pages/Admin/AbuseReports.tsx:67` (border fokus)
- **Why:** oranye dipakai di tombol, badge, gelembung chat, progress bar, border fokus, hover link, dan teks log. Setelah muncul di semua permukaan, oranye tidak lagi menunjuk "ini aksi utama". Paletnya sendiri sehat (netral + 1 aksen + warna status semantik), jadi ini soal disiplin pemakaian, bukan warna.
- **Fix:** batasi `#f6821f` ke tombol primer, fokus, dan brand mark. Gelembung pesan user cukup `bg-white/[0.06]`, nama service di Traces `text-zinc-300`, badge peran `bg-white/5 text-zinc-300`, hover link `hover:text-zinc-100`.

### Layout & Components

#### ADM-04 — Nav admin: 16 link datar, penanda aktif hanya tint, dan memakan layar di ponsel
- **Severity:** High
- **Kepatuhan rule:** R-03; antislop-ui "Scaffold Sidebar" (R-24, R-39)
- **Lokasi:** `resources/js/components/admin-shell.tsx:11-28`, `:95-119` (aktif di `:103-107`)
- **Tell:** `flex max-w-6xl flex-wrap items-center gap-1 px-6 pb-2` berisi 16 link `rounded-md px-2.5 py-1.5 text-[12.5px]`; state aktif hanya `bg-white/[0.06] text-zinc-100`, non-aktif `text-zinc-500 hover:bg-white/5`. Tidak ada grup, tidak ada trigger mobile, tidak ada `aria-current`.
- **Why:** di 375px, 16 item itu menjadi 3–4 baris di dalam header sticky (≈160px tinggi permanen), dan tiap target hanya ~31px (12.5px teks + `py-1.5`), di bawah 44px. Penanda halaman aktif hanya beda tint gelap, hilang di layar redup dan tidak terbaca oleh screen reader.
- **Fix:** kelompokkan dengan label kecil (`text-[10.5px] uppercase tracking-wide text-zinc-500`) menjadi Ringkasan / Operasi / Keamanan / Sistem; di `md` ke atas tampilkan baris, di bawah `md` ganti dengan `<details>` di header: `<summary className="... md:hidden">Menu</summary>` + panel `grid gap-1 p-2`. Beri `aria-current={active ? 'page' : undefined}` dan penanda bentuk, bukan warna saja: `aria-current` + `font-medium` + `border-l-2 border-[#f6821f] pl-2` (garis kiri di sini menandai state nyata, bukan dekorasi). Target: `min-h-11 md:min-h-0` dan `px-2.5`.

#### ADM-05 — Nav console 11 link dalam baris `h-14` tanpa wrap, overflow horizontal di ponsel
- **Severity:** High
- **Kepatuhan rule:** R-03
- **Lokasi:** `resources/js/components/console-shell.tsx:64-92` (nav `:74`), `:79`
- **Tell:** `mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6` + `nav className="flex items-center gap-1"` dengan 11 link `px-2.5 py-1.5 text-[12.5px]`; tidak ada `flex-wrap`, `overflow-x-auto`, `hidden md:flex`, atau menu mobile. Satu-satunya responsif adalah blok organisasi `hidden ... sm:block`.
- **Why:** total lebar 11 link ≈ 750–800px ditambah logo (~120px) dan blok kanan. Di bawah ~900px isi header melampaui viewport; karena tidak ada container yang memotong, halaman ikut bergeser horizontal (Hard Gate R-03). Ini shell tenant, jadi cacatnya dibayar di setiap navigasi pengguna biasa.
- **Fix:** `hidden md:flex` pada `<nav>` dan sediakan trigger mobile yang sama seperti ADM-04 (`<details>` + panel `absolute inset-x-0 top-14 grid gap-1 border-b border-white/10 bg-[#08090a] p-3`). Minimal, sementara: `overflow-x-auto` pada nav dengan `-mx-6 px-6` agar header bisa digeser tanpa menggeser halaman, tetapi trigger tetap diperlukan untuk R-26.

#### ADM-06 — Field dan select tanpa label (placeholder-only)
- **Severity:** High
- **Kepatuhan rule:** R-39
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:723-746` (4 input), `:628-640` (select model); `resources/js/pages/Admin/AbuseReports.tsx:99-105` (input cari), `:64-73` (select status); `resources/js/pages/Admin/Incidents.tsx:106-115` (select status baris)
- **Tell:** `placeholder="Nama provider"`, `placeholder="https://api.example.com/v1"`, `placeholder="API key (write-only)"`, `placeholder="Model default (opsional)"`, `placeholder="Nama Organization, slug, Service, atau hostname"`; select status hanya punya `<option>` tanpa elemen label. Tidak satu pun file memakai `aria-label`/`aria-labelledby` (0 hasil grep `aria-`).
- **Why:** placeholder hilang saat mengetik dan bukan accessible name; select status di daftar Abuse/Incidents tidak punya nama sama sekali, sehingga pembaca layar mengumumkan "combobox" tanpa konteks. R-39 mensyaratkan label terlihat untuk setiap field.
- **Fix:** pakai pola yang sudah ada di halaman ini sendiri, `resources/js/pages/Admin/Incidents.tsx:29-40`: `<label className="block"><span className="mb-1 block text-[11.5px] text-zinc-400">Judul</span><input .../></label>`. Untuk select per baris beri label visual pendek di sel yang sama (`<span className="sr-only">Status laporan</span>` bila ruang tidak cukup, tapi utamakan label terlihat `text-[10.5px] text-zinc-500`).

#### ADM-07 — Dashboard adalah dinding 8 kartu statistik, bukan layar triase
- **Severity:** Medium
- **Kepatuhan rule:** R-14, C-3
- **Lokasi:** `resources/js/pages/Admin/Dashboard.tsx:38-47`, `:51-59`
- **Tell:** `<section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">` berisi 8 `<Stat>` identik (User, Organization, Project, Service, Database, Bucket, Deployment, Backup), lalu 4 kotak status Job yang sama besar.
- **Why:** pekerjaan layar ini adalah "apa yang sedang rusak". Yang menjawabnya (Job gagal, Node tidak sehat, Deployment gagal) tersebar di halaman lain dan tidak punya peringkat; 8 angka total tanpa pembanding tidak mengubah keputusan apa pun. Delapan kartu identik juga menghapus hierarki: kegagalan dan jumlah Bucket tampil sama penting.
- **Fix:** jadikan tiga angka triase sebagai fokus, memakai prop yang sudah ada: Job gagal (`jobs.failed`), Node tidak sehat (`nodes.filter(n => n.status !== 'healthy').length`), Deployment gagal (`recent_deployments.filter(d => d.status === 'failed').length`) dalam satu baris `grid gap-3 sm:grid-cols-3` dengan angka `text-[28px]` dan label status; pindahkan 8 total ke `<details>` "Ringkasan platform" berisi `<Table>` dua kolom. Tanpa delta karangan, tanpa grafik baru.

#### ADM-08 — `Empty` generik: 18 empty state tanpa sebab dan tanpa langkah berikutnya
- **Severity:** Medium
- **Kepatuhan rule:** R-27 + antislop-ui "Placeholder Empty and Loading States"
- **Lokasi:** `resources/js/components/admin-ui.tsx:41-43`; dipakai di `resources/js/pages/Admin/Dashboard.tsx:73`, `:100`, `Runs.tsx` via `admin-jobs.tsx:16`, `Users.tsx:23`, `Workers.tsx` via `admin-jobs.tsx:16`
- **Tell:** `<p className="px-4 py-6 text-center text-[12.5px] text-zinc-500">{children}</p>` dengan isi `Belum ada Node.`, `Belum ada Deployment.`, `Belum ada Job.`, `Belum ada User.`
- **Why:** state-nya ada (R-27 dasar lulus), tetapi "Belum ada X" tidak memberi tahu apakah itu normal (instalasi baru), akibat filter, atau akibat kegagalan. Pengguna tidak tahu harus berbuat apa. Halaman Abuse sudah membuktikan pola yang lebih baik ada di codebase ini (`AbuseReports.tsx:115-118`).
- **Fix:** tambah dua prop opsional pada `Empty`: `hint` dan `action`, dirender sebagai `<p className="mt-1 text-[11.5px] text-zinc-500">` dan `<Link className="mt-2 inline-block text-[11.5px] text-[#f9a45c]">`. Contoh isi: "Belum ada Job. Jalankan Deployment agar Job muncul di sini." untuk Dashboard/Workers, "Belum ada User. User muncul setelah pendaftaran pertama." untuk Users.

#### ADM-09 — Daftar percakapan AiChat tumbuh tanpa batas, mendorong panel chat
- **Severity:** Medium
- **Kepatuhan rule:** C-4 (resilience)
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:575-623` (list `:590`)
- **Tell:** `<aside className="space-y-3">` berisi `<div className="rounded-lg border border-white/10 bg-white/[0.02] p-2">` lalu `conversations.map(...)` tanpa `max-h`/`overflow-y`.
- **Why:** setiap percakapan menambah tinggi aside, halaman memanjang, dan panel `min-h-[600px]` terdorong ke bawah. Setelah beberapa puluh percakapan, kontrol "Percakapan baru" dan transcript tidak lagi terlihat bersamaan; di ponsel biayanya lebih besar karena kolom ditumpuk.
- **Fix:** `max-h-[280px] overflow-y-auto` (dan `lg:max-h-[calc(100vh-16rem)]`) pada container daftar, plus `shrink-0` pada tombol "Percakapan baru" dan `ContextMeter`. Scroll area harus tetap bisa dijangkau keyboard: container `tabIndex={0}` dengan `focus-visible:outline-2 focus-visible:outline-offset-2`.

#### ADM-10 — Tombol arsip "×" 13px tanpa padding dan tanpa accessible name
- **Severity:** High
- **Kepatuhan rule:** R-03, R-39
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:613-620`
- **Tell:** `<button type="button" title="Arsipkan" ... className="text-[13px] text-zinc-600 transition hover:text-red-400">×</button>`
- **Why:** target sentuh ~13px, menempel pada tombol percakapan di sebelahnya, dan aksinya destruktif (arsip). `title` bukan nama yang diandalkan pembaca layar dan tidak muncul di sentuh. Warna default `text-zinc-600` (2.58:1) membuat tombol hampir tak terlihat.
- **Fix:** `<button type="button" aria-label="Arsipkan percakapan" className="flex size-8 shrink-0 items-center justify-center rounded-md text-zinc-400 transition hover:bg-red-500/10 hover:text-red-300 md:size-7"><span aria-hidden="true">×</span></button>`; jadikan baris percakapan memakai `button` penuh (bukan `div` dengan hover) agar affordance hover sesuai dengan area klik.

#### ADM-11 — Tidak ada `cursor-pointer` pada kontrol mana pun
- **Severity:** High
- **Kepatuhan rule:** R-39
- **Lokasi:** `resources/css/app.css:1-14` (tidak ada `@layer base`); seluruh string tombol, mis. `resources/js/components/admin-shell.tsx:86`, `resources/js/pages/Admin/AiChat.tsx:581`, `resources/js/pages/Admin/AbuseReports.tsx:77`
- **Tell:** `app.css` hanya berisi `@import`, `@source`, dan `@theme`; tidak ada aturan `cursor: pointer`/`not-allowed`. Tombol memakai `rounded-md border border-white/10 px-2.5 py-1.5 ...` tanpa `cursor-pointer`.
- **Why:** `<button>` default-nya `cursor: default`, jadi seluruh tombol submit ("Simpan", "Buat", "Kirim", "Coba lagi") menampilkan panah saat hover, sementara link menampilkan tangan. Satu UI memberi dua sinyal berbeda untuk hal yang sama.
- **Fix:** karena konvensi repo melarang class CSS baru, tambahkan utility ke string tombol: `cursor-pointer disabled:cursor-not-allowed`. Paling hemat: ekspor satu string dari TS (diizinkan AGENTS.md), mis. `export const btn = 'cursor-pointer disabled:cursor-not-allowed rounded-md border border-white/10 px-2 py-1 text-[11px] ...'` di `components/admin-ui.tsx`, lalu pakai di semua tombol.

#### ADM-12 — Tombol primer tanpa state hover/active
- **Severity:** High
- **Kepatuhan rule:** R-39
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:581`, `:761`, `:834`; `resources/js/pages/Admin/Incidents.tsx:68`
- **Tell:** `rounded-md bg-[#f6821f] text-[12.5px] font-medium text-[#07130d] disabled:opacity-50` (tanpa `hover:`/`active:`); bandingkan tombol sekunder yang punya `transition hover:border-white/20 hover:text-white`.
- **Why:** tombol paling penting di layar justru satu-satunya yang tidak bereaksi saat hover/tekan. State disabled ada, hover dan active tidak, sehingga afordansi aksi utama lebih lemah daripada tombol sekunder.
- **Fix:** `bg-[#f6821f] text-[#07130d] transition hover:bg-[#ff9a3c] active:bg-[#e0741a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f6821f] disabled:cursor-not-allowed disabled:opacity-50`. Kontras teks `#07130d` di atas oranye tetap 7.34:1.

#### ADM-13 — Skala tinggi kontrol ad hoc (26/30/34/40px) dalam satu baris form
- **Severity:** Low
- **Kepatuhan rule:** R-11 (konsistensi sistem)
- **Lokasi:** `resources/js/pages/Admin/AbuseReports.tsx:67` vs `:104` vs `:77`; `resources/js/pages/Admin/Incidents.tsx:17` vs `:109`; `resources/js/pages/Admin/AiChat.tsx:115` vs `:834`
- **Tell:** `h-[30px]` (select baris), `h-[34px]` (input cari/form), `h-[40px]` (composer), tombol simpan `px-2 py-1` (≈26px). Tiga nilai padding horizontal berbeda (`px-1.5`, `px-2`, `px-2.5`).
- **Why:** dalam satu baris (select 30px + tombol 26px) tinggi kontrol tidak sejajar; di form Incidents select 34px bercampur input 34px (oke) tetapi select status daftar 30px. Bukan pelanggaran gate, tapi terbaca sebagai kurang satu sistem.
- **Fix:** tetapkan dua ukuran: kontrol baris `h-8` dan kontrol form `h-9`, tombol mengikuti `h-8`/`h-9` (bukan padding vertikal bebas); satu padding horizontal `px-2.5`.

### Typography

Tidak ada pelanggaran R-06. `font-sans` memakai Instrument Sans (bukan Inter/Geist default) dan mono hanya untuk data mesin (ID, URL, log build: `Logs.tsx:28`, `Traces.tsx:24`, `admin-jobs.tsx:34`, `log-stream.tsx:111`). `uppercase tracking-wide` (0.025em) pada Th/Stat adalah konvensi tabel padat, bukan eyebrow marketing `HOW IT WORKS`. Satu-satunya masalah keterbacaan berasal dari kontras (ADM-01), bukan dari jenis huruf.

### Motion

#### ADM-15 — Dua `animate-pulse` tanpa `motion-reduce`
- **Severity:** Medium
- **Kepatuhan rule:** R-19, R-39
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:254`, `:804`
- **Tell:** `running ? 'animate-pulse bg-amber-400' : failed ? 'bg-red-400' : 'bg-emerald-400'` dan `<p className="animate-pulse text-[12px] text-zinc-500">Berpikir…</p>`
- **Why:** keduanya menandai state nyata (tool berjalan, model menjawab), jadi denyut bukan dekorasi murni. Tetapi (a) tidak berhenti saat `prefers-reduced-motion: reduce` (tidak ada `motion-reduce` di seluruh `resources/js` admin; satu-satunya match ada di `welcome/terrain.ts`), dan (b) teks di sebelahnya sudah menyatakan state, sehingga denyut hanya menambah noise visual.
- **Fix:** `animate-pulse motion-reduce:animate-none` pada keduanya, atau buang denyut dan sisakan dot statis + label. Untuk pengumuman state ke screen reader, tambahkan `role="status" aria-live="polite"` pada baris "Berpikir…"/"menjalankan…", bukan pada seluruh transcript.

### Performance/Web Vitals

#### ADM-16 — Re-render seluruh transcript per token dan key berbasis indeks (risiko INP, belum diukur)
- **Severity:** Low
- **Kepatuhan rule:** R-40 (mekanisme), R-35 (belum diukur)
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:399-417`, `:780-808` (key `:794`); `resources/js/components/log-stream.tsx:109-117` (key `:116`)
- **Tell:** setiap `text` delta memanggil `setMessages((current) => current.map(...))` lalu `parts` dikloning; render memetakan semua pesan dan memakai `key={index}` untuk part. LogStream menyimpan 2000 baris (`current.slice(-1999)`) dan merender semuanya dengan `key={index}`.
- **Why:** biaya render tumbuh linear terhadap panjang percakapan untuk setiap token; key indeks membuat React me-reconcile ulang node yang bergeser saat part baru disisipkan. Ini penyebab INP yang mungkin, bukan angka terukur: tidak ada trace/field data di audit ini.
- **Fix:** key stabil `key={part.toolCallId ?? `${message.id}-${index}`}` minimal, dan pisahkan komponen `Message`/`MessagePart` dengan `memo` agar hanya pesan terakhir yang re-render. Untuk LogStream, batasi render (mis. 300 baris terakhir + tombol "muat sebelumnya") dan gunakan `key={`${line}-${index}`}`.

### Copy/Content

#### ADM-17 — Em dash dipakai sebagai glyph nilai kosong
- **Severity:** High (gate absolut; dampak visual kecil)
- **Kepatuhan rule:** R-02
- **Lokasi:** `resources/js/components/admin-shell.tsx:32` (`return '—'`), `resources/js/components/admin-jobs.tsx:39` (`job.lastError ?? '—'`), `resources/js/pages/Admin/Settings.tsx:162` (`row.provider ?? '—'`), `resources/js/pages/Admin/AbuseReports.tsx:158`, `:169`, `resources/js/pages/Admin/AiChat.tsx:775` (`|| '—'`)
- **Tell:** karakter U+2014 `—` dirender sebagai pengganti null: timestamp kosong, error kosong, provider kosong, daftar tool kosong.
- **Why:** R-02 melarang karakter em dash di teks apa pun di luar carve-out dokumentasi. Ini bukan prosa, tapi tetap teks yang dirender; gate-nya absolut sehingga tidak bisa "dianggap dekorasi tabel".
- **Fix:** ganti dengan `'-'` (hyphen) atau kata yang jujur: "belum ada", "tanpa pesan", "tidak tersedia". `formatTime` mengembalikan `'-'`; `job.lastError ?? 'tanpa pesan'`; `row.provider ?? 'tidak tersedia'`; `(status?.tools ?? []).join(', ') || 'belum ada'`.

#### ADM-18 — Bahasa campur: nav dan judul Inggris, isi dan tombol Indonesia
- **Severity:** Medium
- **Kepatuhan rule:** C-1; R-16 (bahasa spesifik); konvensi AGENTS.md "Bahasa UI memakai Bahasa Indonesia ... jangan mencampur bahasa dalam satu layar"
- **Lokasi:** `resources/js/components/admin-shell.tsx:11-28` (Overview, Users, Providers, Usage, Infrastructure, Workers, Runs, Logs, Errors, Incidents, Findings, Traces, Abuse, Status, Settings); `resources/js/pages/Admin/Dashboard.tsx:50` ("Job queue"), `Errors.tsx:38` ("Failed jobs"), `AbuseReports.tsx:41` ("Abuse reports"), `:92` ("Cross-organization search"), `Providers.tsx:57` ("Assistant provider")
- **Tell:** satu layar memuat "Buat insiden" + "Failed deployments" + "Simpan"; nav seluruhnya Inggris (kecuali label brand "Admin"), sedangkan tombol, empty state, dan body copy Indonesia. Status enum juga dirender mentah: `{status.replaceAll('_', ' ')}` di `admin-shell.tsx:148`, opsi `queued`/`investigating`/`triaged` di `AbuseReports.tsx:69-72` dan `Incidents.tsx:111-114`.
- **Why:** pengguna yang sama membaca dua kosakata untuk hal yang sama; "Runs" dan "Job" bersebelahan tanpa pemetaan. Ini juga melanggar konvensi repo secara langsung, bukan sekadar preferensi.
- **Fix:** Indonesia-kan label navigasi (Ringkasan, Pengguna, Provider, Pemakaian, Infrastruktur, Worker, Job, Log, Error, Insiden, Temuan, Trace, Abuse, Status, Pengaturan) dan judul kartu ("Antrean Job", "Job gagal", "Deployment gagal", "Cari lintas Organization"), lalu petakan enum di satu tempat: `const statusLabel = { queued: 'menunggu', running: 'berjalan', succeeded: 'selesai', failed: 'gagal', investigating: 'diselidiki', identified: 'teridentifikasi', monitoring: 'dipantau', resolved: 'selesai' }`.

#### ADM-19 — `<html lang="en">` untuk UI berbahasa Indonesia
- **Severity:** Medium
- **Kepatuhan rule:** R-39
- **Lokasi:** `resources/views/app.html:2` (shell dokumen, di luar daftar file tetapi membungkus semua halaman)
- **Tell:** `<html lang="en">` sementara seluruh copy halaman berbahasa Indonesia.
- **Why:** pembaca layar memilih pelafalan Inggris untuk teks Indonesia; pemeriksa ejaan dan terjemahan otomatis juga salah bahasa. `lang` yang salah lebih buruk daripada tidak ada karena mengaktifkan aturan pronunsiasi yang keliru.
- **Fix:** `<html lang="id">`. Satu atribut, tanpa perubahan CSS.

#### ADM-20 — Hasil sukses dan kegagalan berbagi satu banner "error" berwarna amber
- **Severity:** Low
- **Kepatuhan rule:** C-1, R-31
- **Lokasi:** `resources/js/pages/Admin/AiChat.tsx:516-530`, `:656-660`
- **Tell:** `setError(result.ok ? \`Provider OK, ${result.models ?? 0} model tersedia.\` : (result.message ?? 'Gagal.'))` dirender oleh `<div className="border-b border-amber-400/20 bg-amber-400/10 px-4 py-2 text-[12px] text-amber-200">`.
- **Why:** pesan sukses ("Provider OK") muncul di banner yang sama dengan kegagalan API, dan keduanya kuning peringatan. Pengguna harus membaca kalimat untuk tahu apakah aksinya berhasil; warna tidak lagi membawa makna.
- **Fix:** pisahkan state `notice` dari `error`: sukses `border-emerald-400/20 bg-emerald-400/10 text-emerald-200`, gagal `border-red-500/20 bg-red-500/10 text-red-300`. `setError` hanya untuk kegagalan.

## Prioritas Perbaikan

1. **ADM-01** — sapu `text-zinc-500` → `text-zinc-400` dan `text-zinc-600` → `text-zinc-400`/disabled-only (62 titik, satu pass, dampak terbesar).
2. **ADM-06** — label terlihat untuk 6 field/select, memakai pola `Incidents.tsx:29-40` yang sudah ada.
3. **ADM-11 + ADM-12** — `cursor-pointer`/`disabled:cursor-not-allowed` plus `hover:`/`active:` pada tombol, lewat satu string class bersama di TS.
4. **ADM-04** — nav admin: grup + `aria-current` + `font-medium`/border state + trigger `<details>` di bawah `md`.
5. **ADM-05** — nav console: `hidden md:flex` + menu mobile; ini overflow halaman, bukan sekadar rapi.
6. **ADM-10** — tombol arsip: `aria-label`, target ≥32–44px, `text-zinc-400`, baris jadi `<button>` penuh.
7. **ADM-17 + ADM-18 + ADM-19** — sapu em dash, Indonesia-kan nav/judul/enum, `lang="id"`.
8. **ADM-07** — Dashboard: tiga angka triase sebagai fokus, delapan total masuk `<details>`.
9. **ADM-08** — `Empty` dengan `hint`/`action` (18 pemakaian ikut membaik sekaligus).
10. **ADM-09 + ADM-15 + ADM-16** — AiChat: batasi tinggi daftar percakapan, `motion-reduce:animate-none`, key stabil + `memo` per pesan.

## Yang sudah benar

- **Tidak ada data karangan (R-17, R-38).** Semua angka berasal dari prop server: `counts.users ?? 0` … `counts.backups ?? 0` (`Dashboard.tsx:39-46`), `totals.*` (`Usage.tsx:31-38`). Tidak ada delta "+12%", feed aktivitas, atau testimoni.
- **Status tidak pernah warna-saja.** `StatusBadge` selalu merender teks status di dalam chip (`admin-shell.tsx:137-149`); badge urgent Findings juga berisi kata "urgent" (`Findings.tsx:35-40`).
- **Semua tujuan navigasi nyata (R-24, R-26).** 16 href di `admin-shell.tsx:11-28` semuanya punya rute di `src/routes/web.rs:133-157`; setiap tombol adalah submit `<Form>` atau punya `onClick` (mis. `AiChat.tsx:249`, `:356`, `:616`). Tidak ada kontrol mati.
- **Tabel tidak memaksa halaman melebar.** `Table` membungkus `<table>` dalam `overflow-x-auto` (`admin-ui.tsx:53-58`), dan form Incidents memakai `flex flex-wrap` (`Incidents.tsx:26`) sehingga tidak ada overflow dari tabel/form itu sendiri.
- **Disiplin visual: nol gradient, shadow, glow, ikon dekoratif, emoji.** Grep `gradient|shadow-|ring-|glow` di 21 file menghasilkan 0; satu aksen oranye dengan warna status semantik (emerald/amber/red) di atas netral. Tema gelap punya alasan produk yang sah (console operasional, R-21).
- **Angka rata dan mono dibatasi.** `tabular-nums` pada nilai (`admin-ui.tsx:7`, `:64`; `Usage.tsx:61-64`) dan `font-mono` hanya untuk data mesin (`Logs.tsx:28`, `Traces.tsx:24`), bukan untuk heading.

## Catatan

- **Em dash hanya muncul sebagai glyph null**, tidak pernah di prosa. Tetap dicatat sebagai ADM-17 karena R-02 absolut, tetapi perbaikannya kosmetik: pengganti `-`/kata lebih jujur, bukan masalah desain.
- **`uppercase tracking-wide` pada Th/Stat** (21+ titik) adalah konvensi tabel padat dan bukan tell R-06; jangan diubah demi "anti-slop".
- **Tipe 10.5–13px** wajar untuk dashboard operasional padat (purpose test), asalkan kontras diperbaiki. Mengecilkan lebih jauh atau memperbesar semuanya akan merusak density.
- **Badge kapsul "Admin"** (`admin-shell.tsx:71`, `rounded-full border ... uppercase`) adalah label peran nyata, bukan badge dekoratif "AI Powered"; tidak perlu dihapus.
- **Tiga panah "→"** (`admin-shell.tsx:117`, `Dashboard.tsx:68`, `:95`) semuanya menandai drill-down ke halaman yang ada; bukan pola R-08.
- **Ritme halaman seragam** (judul + satu Card + daftar) konsisten di 14 halaman. Untuk RHYTHM 1 yang disengaja pada console operasional ini benar; jangan menambah variasi komposisi hanya agar terlihat "dirancang".
- **Fokus input = `outline-none` + `focus:border-[#f6821f]`** (`Incidents.tsx:17`, `AiChat.tsx:115`): penggantinya valid (7.43:1 terhadap latar), jadi lulus R-32, tetapi hanya 1px warna. `focus-visible:outline-2` akan lebih jelas; opsional.
- **Providers dan Settings menampilkan tabel OAuth/Email yang sama** (`Providers.tsx:83-129` vs `Settings.tsx:78-129`) dengan kolom berbeda. Ini duplikasi konten produk (C-3), bukan pola visual; putuskan satu rumah sebelum menambah kolom.
- **Font eksternal** dimuat lewat stylesheet pihak ketiga di `<head>` (`app.html:7`). R-40 hanya melarang script render-blocking, jadi bukan gate fail, tetapi ini kandidat LCP; self-host atau `preload` bila ada pengukuran.
- **Tidak ada `<img>/<video>/<iframe>`** di seluruh scope, sehingga klausul media R-40 (dimensi, `fetchpriority`, lazy) tidak berlaku.
- **R-35 tidak dijalankan**: audit ini statis, tanpa build/klik browser. Temuan layout mobile adalah inferensi dari kelas, dan klaim performa ditandai "belum diukur".
- **Belum ada `DESIGN.md`/dials tertulis** (R-31, R-37). Arah de-facto bisa dibaca sebagai console operasional gelap, dial ENERGY 1 / RHYTHM 1 / MOTION 1; tulis satu baris di dokumen desain agar keputusan berikutnya tidak diulang dari nol.
