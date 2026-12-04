---
status: supersedes ADR-0008
---

# Control Plane ditulis ulang dengan Laravel for Rust

Setelah cutover produksi, satu-satunya Control Plane yang dilayani adalah crate di akar repo (Laravel for Rust 0.1.4 + Inertia v3 + React), dan satu-satunya Node Agent adalah `agent-rs/`. Pohon Next.js/Go lama — `app/`, `lib/`, `worker/`, `agent/`, `assistant-agent/`, `features/`, `components/`, `database/`, `scripts/`, `tests/`, `test/` — dihapus dari `main`.

Alasannya bukan sekadar bahasa: dua implementasi yang sama-sama hidup membuat setiap perbaikan harus dikerjakan dua kali, dan router, worker, serta tipe domain di pohon lama sudah tidak lagi menerima trafik. Menyimpan keduanya di `main` juga membuat CI harus menjalankan dua toolchain penuh untuk perubahan yang hanya menyentuh satu sisi.

Konsekuensi yang diterima:

- Riwayat lengkap tetap tersedia di branch `archive/legacy-nextjs-tree`, bukan di `main`. Menghidupkan kembali pohon lama berarti memeriksa ulang seluruh migrasi database yang berjalan setelah cutover.
- **ADR-0008 tidak berlaku lagi**: `features/admin/**` ikut terhapus, dan UI Platform Admin sekarang hidup sebagai komponen React di `resources/js/pages/Admin/**`. Paritas yang dijaga sekarang adalah perilaku dan kosakata visual, bukan byte-identik dengan stealth-forge.
- Skema PostgreSQL dipertahankan apa adanya. Model Rust memetakan tabel camelCase yang sudah ada; migrasi baru hanya aditif.
- `contracts/agent.openapi.yaml` tetap menjadi satu-satunya kontrak HTTP antara Control Plane dan Node Agent. Artefak generator Go (`internal/api/generated.gen.go`, `contracts/generated/`) dihapus karena tidak ada lagi konsumen Go.
- CI berisi dua job Rust saja: `control-plane` (termasuk frontend) dan `agent-rs`.
