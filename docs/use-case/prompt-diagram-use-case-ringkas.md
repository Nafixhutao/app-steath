# Prompt Gambar — Use Case Diagram Stealth Hosting (2 Aktor)

Prompt siap tempel untuk AI Image Generator. Hasil render: `09-ringkas-2-aktor.png`.

- **Aktor:** Customer (Member Organisasi), Platform Admin
- **Login/Logout:** satu use case bersama di tengah, disosiasikan ke kedua aktor
- **Relasi:** `«include»`/`«extend»` menempel pada induknya, tanpa panel terpisah
- **Tanpa kode UC** dan tanpa nomor urut

## Use case yang digambar

**Customer (kiri, 11):**
Mendaftar Akun · Mengelola Organisasi, Tim & Kuota · Memantau Kuota ·
Mengelola Project · Men-deploy Service · Mengelola Service ·
Mengelola Runtime & Environment Variable · Mengelola Volume ·
Melihat Detail Database · Mengelola Database & Backup · Menambahkan Custom Domain

**Platform Admin (kanan, 12):**
Melihat Overview Platform · Memantau Infrastruktur & Node · Menelusuri Log Build ·
Meninjau Trace & Error · Meninjau Antrean Build & Run · Memantau Penggunaan Platform ·
Mengelola Insiden · Mengatur Status Page · Menangani Abuse Report ·
Meninjau Scan Findings · Menangguhkan Service & Organisasi ·
Mengelola Akun & Provider Sign-in

**Bersama (tengah):** Login / Logout — dihubungkan ke Customer dan Platform Admin.

**Perluasan (elips kecil):**

- Menerima Undangan Organisasi → `«include»` ke **Login / Logout**
- Membatalkan Deployment → `«extend»` ke **Men-deploy Service**
- Menampilkan Password Database → `«extend»` ke **Melihat Detail Database**
- Memverifikasi Custom Domain → `«extend»` ke **Menambahkan Custom Domain**

---

## PROMPT (salin mulai baris di bawah ini)

```text
Buatkan satu Use Case Diagram UML profesional untuk platform PaaS. Gaya diagram teknis dari buku, bukan ilustrasi.

JUDUL
- Tengah atas, tebal: "Use Case Diagram — Stealth Hosting Platform"
- Baris kedua lebih kecil: "Sistem: Stealth Hosting Platform (PaaS) — Control Plane"

KANVAS
- Landscape, minimal 2800 x 2000, tajam seperti vektor, latar putih #FFFFFF.
- Tanpa tekstur, watermark, bayangan, gradasi, atau efek 3D.
- Font sans-serif (Inter/Helvetica), teks hitam, terbaca pada zoom 100%.
- Semua label bahasa Indonesia, ejaan persis, tanpa kode UC atau nomor urut.

BATAS SISTEM
- Persegi panjang bersudut membulat, garis #2F3E4E 2px, isi #FBFCFE, lebar 63% kanvas di tengah.
- Label tebal di pojok kiri atas: "Stealth Hosting Platform", caption kecil "Batas sistem — Control Plane".

AKTOR TEPAT DUA, di luar batas sistem, stick figure UML, sejajar vertikal di tengah:
- Kiri "Customer" dengan sub-label "(Member Organisasi)".
- Kanan "Platform Admin".

USE CASE KOLOM KIRI (11 elips): "Mendaftar Akun", "Mengelola Organisasi, Tim & Kuota", "Memantau Kuota", "Mengelola Project", "Men-deploy Service", "Mengelola Service", "Mengelola Runtime & Environment Variable", "Mengelola Volume", "Melihat Detail Database", "Mengelola Database & Backup", "Menambahkan Custom Domain".

USE CASE KOLOM KANAN (12 elips): "Melihat Overview Platform", "Memantau Infrastruktur & Node", "Menelusuri Log Build", "Meninjau Trace & Error", "Meninjau Antrean Build & Run", "Memantau Penggunaan Platform", "Mengelola Insiden", "Mengatur Status Page", "Menangani Abuse Report", "Meninjau Scan Findings", "Menangguhkan Service & Organisasi", "Mengelola Akun & Provider Sign-in".

USE CASE BERSAMA DI TENGAH: satu elips lebih tegas bertuliskan "Login / Logout", diletakkan tepat di tengah-tengah antara dua kolom, pada ketinggian yang sama dengan kedua aktor. Tarik satu garis solid tanpa panah dari Customer ke sisi kiri elips ini, dan satu garis solid tanpa panah dari Platform Admin ke sisi kanan elips ini. Kedua garis hampir horizontal, melewati celah kosong di antara dua kolom tanpa menembus elips lain.

Susun tiap kolom dalam dua blok (6 elips atas, sisanya bawah) agar ada celah horizontal selebar mungkin di tengah untuk garis Login / Logout.

RELASI «include» DAN «extend», TANPA PANEL TERPISAH:
- "Menerima Undangan Organisasi" (elips kecil di tengah, di bawah Login / Logout) dengan panah putus-putus mengarah ke atas menuju "Login / Logout", label «include» di samping panah.
- "Membatalkan Deployment" (elips kecil) panah putus-putus ke kiri menuju "Men-deploy Service", label «extend».
- "Menampilkan Password Database" panah ke kiri menuju "Melihat Detail Database", label «extend».
- "Memverifikasi Custom Domain" panah ke kiri menuju "Menambahkan Custom Domain", label «extend».

ASOSIASI
- Garis solid tanpa panah dari Customer ke kesebelas elips kolom kiri.
- Garis solid tanpa panah dari Platform Admin ke kedua belas elips kolom kanan.
- Tidak ada garis yang menembus elips.

LEGENDA di kiri bawah luar batas sistem: stick figure = "Aktor"; elips = "Use Case"; garis solid = "Asosiasi"; garis putus-putus berpanah = "«include» / «extend»".

LARANGAN
1. Jangan menambah aktor, use case, atau garis di luar daftar.
2. Jangan menulis "User", "Admin", "Superadmin", "Pengunjung Publik", "Instance Server", "Worker", atau "Caddy".
3. Jangan mengubah atau salah mengeja label; tanpa kode UC atau nomor urut.
4. Jangan memisahkan relasi ke panel atau kotak tersendiri.
5. Jangan memberi panah pada garis asosiasi aktor–use case.
6. Jangan memakai latar gelap, gradasi, ikon, foto, atau gaya kartun.
```

## Catatan akurasi

1. Login dan logout **digabung menjadi satu use case** sesuai permintaan, dan disosiasikan ke kedua aktor karena keduanya memakai autentikasi Better Auth yang sama.
2. Tidak ada pendaftaran mandiri untuk Platform Admin — akunnya ditentukan `PLATFORM_ADMIN_EMAILS`, jadi hanya Customer yang punya "Mendaftar Akun".
3. `«include»` dari Menerima Undangan Organisasi ke Login / Logout: menerima undangan selalu butuh sesi.
4. `«extend»` hanya untuk perilaku opsional: batalkan deployment, verifikasi domain, tampilkan password.
5. Peran `owner`/`admin`/`member` bukan aktor; itu pembatasan izin di dalam Customer.
