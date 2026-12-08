# Pratinjau komponen

Halaman kecil untuk **melihat** komponen console di browser sungguhan, tanpa
mengubah aplikasi dan tanpa deploy. Isinya komponen asli:

- `vendor/deployment-process.tsx` — salinan **byte-identik** dari commit
  `919755c`, dengan ikon Nucleo aslinya.
- Komponen bersama dari `resources/js/components/ui.tsx` (Badge, Dot, Stat,
  Field, Empty, tombol).

## Jalankan di komputer sendiri

```bash
npm ci
npm run preview:components
```

Buka URL yang dicetak Vite — <http://localhost:5199>.

Tidak perlu langkah tambahan: paket ikon `nucleo-ui-essential-fill-duo-18`
sudah tercatat di `package.json`, jadi ikut terpasang oleh `npm ci`.

## Build statis (opsional)

```bash
npm run preview:components:build   # hasil di .scratch/component-preview/dist
```

`dist/` berisi HTML + aset mandiri dengan path relatif, jadi bisa dibuka lewat
`file://` atau di-host di mana saja. Folder ini di-ignore git.

## Kenapa ada shim

Dua berkas di `vendor/` bukan bagian dari komponen:

| Berkas | Alasan |
| --- | --- |
| `vendor/lib-utils.ts` | `@/lib/utils` ikut terhapus saat `e3ed0fe`, padahal komponen mengimpornya. Isinya sama: re-export `cn` dari Kumo. |
| `preview.css` | Entry Tailwind sendiri untuk halaman ini. Lihat di bawah. |

Karena itu `deployment-process.tsx` sendiri tetap tanpa satu pun perubahan.

## Kenapa `preview.css` tidak mengimpor `app.css`

`@import 'tailwindcss'` tanpa argumen memindai **seluruh project root**. Kalau
file ini mengimpor `resources/css/app.css`, setiap utility di `main.tsx` ikut
terbaca dan masuk ke `public/build` — hash CSS produksi berubah dari
`98070add…` ke `d45e94e0…` (129 selector tambahan).

Jadi dua hal dilakukan:

1. `preview.css` memuat ulang rantai Tailwind dengan `@source` yang hanya
   menunjuk `resources/js` + Kumo, tidak memindai root.
2. `resources/css/app.css` mendapat satu baris `@source not
   '../../.scratch/component-preview'` agar folder preview tidak pernah ikut
   ke bundel aplikasi. Baris itu tidak mengubah hasil build produksi — sudah
   diverifikasi dengan membandingkan hash dan isi CSS dengan server.

`resources/js`, `resources/css`, dan komponen aplikasi tidak diubah.

## Catatan

- Folder ini dikecualikan dari lint/format repo (`vite.config.ts` →
  `ignorePatterns: ['.scratch/**']`), jadi `npm run check` tetap 63 file.
