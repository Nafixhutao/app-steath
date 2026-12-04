# Node Agent tetap proses dan image terpisah

`agent-rs/` tetap menjadi container sendiri, dengan crate, Dockerfile, dan job CI sendiri. Ia tidak dilebur ke binary Control Plane, dan Control Plane tidak pernah memegang Docker socket. Keputusan ini berlaku untuk topologi satu node yang sekarang maupun penambahan node berikutnya.

Satu-satunya proses yang boleh menyentuh `/var/run/docker.sock` adalah Node Agent. Control Plane melayani HTTP publik, cookie Member, dan Inertia; Node Agent hanya dijangkau lewat `http://agent:8081` dengan bearer token dan tidak punya port publik. Menggabungkan keduanya berarti satu RCE di permukaan web langsung menjadi kendali penuh atas host, karena socket Docker praktis setara root. Batas itu tidak bisa dikompensasi dengan review kode atau flag konfigurasi.

## Kenapa bukan satu workspace, dua entrypoint

Bentuk yang serius dipertimbangkan: satu Cargo workspace dan satu image dengan dua entrypoint, `laravel serve` dan `laravel agent`, tetap dijalankan sebagai dua container dengan privilege berbeda. Batas keamanannya sama, dan operasionalnya sedikit lebih ringkas.

Ditolak karena keuntungannya hanya kerapian, sementara biayanya nyata:

- Image Control Plane yang menghadap internet harus ikut memuat Docker CLI, `trivy`, kredensial database bersama, dan alat provisioning. Sekarang image publik 253 MB tanpa satu pun dari itu; image Agent 677 MB dan tidak pernah terekspos.
- Kedua sisi punya siklus rilis dan beban yang berbeda. Build tenant yang macet atau scan berat tidak boleh menahan request web, dan deploy Control Plane tidak boleh menyentuh container tenant. Dua image membuat pemisahan itu default, bukan hasil disiplin operator.
- Menyatukan workspace berarti setiap perubahan dependensi salah satu sisi ikut mengompilasi ulang sisi lain, padahal `agent-rs/` sudah punya lockfile sendiri dan dikompilasi dengan toolchain serta flag rilis yang berbeda.
- Kredensial infrastruktur (`MYSQL_ROOT_PASSWORD`, `PGDB_POSTGRES_PASSWORD`, `MINIO_ROOT_*`) hanya perlu ada di environment Node Agent. Satu image bersama membuatnya jauh lebih mudah bocor ke proses yang menangani cookie User.

Biaya yang tersisa dari pemisahan ini sudah kecil: `docker compose up -d` menyalakan keduanya, dan kontraknya sudah eksplisit di `contracts/agent.openapi.yaml` serta `laravel/src/platform/node_agent.rs`.

## Konsekuensi

- Setiap operasi Docker, Build, routing Caddy, provisioning Database/Bucket, scan, dan metrik host harus punya operasi bernama di Node Agent dan tercermin di kontrak OpenAPI. Control Plane tidak boleh menambah jalur Docker langsung, termasuk lewat `docker` CLI di dalam container-nya.
- Endpoint baru harus ditambahkan ke `contracts/agent.openapi.yaml`, `agent-rs/src/api/contract.rs`, dan klien di `laravel/src/platform/node_agent.rs` dalam satu perubahan.
- Kegagalan Node Agent terlihat sebagai kegagalan operasi (`502`/`409`), bukan sebagai panic Control Plane. Sebaliknya, Control Plane bisa di-restart tanpa menghentikan container tenant.

## Kapan ditinjau ulang

Keputusan ini dibuka lagi hanya bila salah satu terjadi:

- Node Agent perlu diskalakan terpisah dari Control Plane, misalnya satu Control Plane mengelola banyak node dengan beban berbeda.
- `agent.openapi.yaml` berulang kali tidak sinkron dengan implementasi sehingga seam-nya lebih mahal daripada pemisahannya.
- Beban Node Agent menyusut sampai tidak lagi membutuhkan alat privileged, sehingga image-nya bisa digabung tanpa memperbesar attack surface.

Selama tiga hal itu belum terjadi, menggabungkan hanya menambah risiko tanpa manfaat yang dirasakan User.
