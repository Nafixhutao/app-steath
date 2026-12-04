# Deploy ke satu VPS

Runbook ini memasang seluruh platform di satu VPS dengan Docker Compose dan
Cloudflare Tunnel. Tidak ada port publik yang dibuka: satu-satunya jalan masuk
adalah tunnel, dan satu-satunya proses yang memegang Docker socket adalah Node
Agent.

## Bentuk deployment

```
Cloudflare (TLS publik)
   |
   | tunnel
   v
cloudflared ---> http://control-plane:3000      (console.<domain>)
   |
   +-----------> https://caddy:443               (*.<platform-domain>)

Compose network (internal):
  postgres  redis  control-plane  worker  scheduler  agent  caddy  minio
                                                       |
                                                       +- /var/run/docker.sock
```

- `migrate` jalan sekali per `up` dengan `./control-plane migrate --force`, mengambil
  advisory lock PostgreSQL, lalu keluar. Control Plane, worker, dan scheduler
  menunggu `service_completed_successfully`.
- Control Plane **tidak** memegang Docker socket. Ia memanggil Node Agent lewat
  `http://agent:8081` dengan bearer token.
- Caddy tidak punya site block di Caddyfile. Node Agent membuat server `:443`
  lewat admin API dan menulis ulang route setiap Deploy. Karena Caddy menolak dua
  server pada listener yang sama, dashboard tidak lewat Caddy: tunnel
  mengarahkannya langsung ke Control Plane.
- Database tenant dan Bucket tinggal di server bersama (`stealth-pgdb`,
  `stealth-mysql`, `stealth-minio`, `stealth-pma`). Lihat ADR-0012 dan ADR-0013.

## 1. Prasyarat di VPS

Ubuntu 24.04, Docker 27+, Compose v2.20+ (butuh
`service_completed_successfully`), Rust 1.100+ dan Node 24 untuk membangun
binary serta aset di host.

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"
newgrp docker
docker compose version
```

## 2. Kode dan env

```bash
mkdir -p /home/ubuntu/paas
cd /home/ubuntu/paas
# salin repo (git clone, rsync, atau scp)
```

Satu file env di akar repo, `.env`, memuat default framework (`APP_KEY`, driver
session/cache/queue, `APP_URL`) sekaligus rahasia produksi. Salin dari
`.env.example` lalu isi `APP_KEY` dengan `openssl rand -base64 32`.

Jangan pernah menimpa `.env` di server dengan `.env.example`; isinya rahasia
nyata.

Nilai minimal yang harus diisi:

| Key                         | Contoh                                                          |
| --------------------------- | --------------------------------------------------------------- |
| `APP_URL`                   | `https://console.<domain>`                                      |
| `POSTGRES_PASSWORD`         | password acak                                                   |
| `DATABASE_URL`              | `postgres://stealth:<password>@postgres:5432/stealth_hosting`   |
| `ENV_ENCRYPTION_KEY`        | 32 byte base64 atau 64 hex                                      |
| `PLATFORM_ADMIN_EMAILS`     | email admin, dipisah koma                                       |
| `PLATFORM_DOMAIN`           | `<domain>` (satu level, mis. `cherome.my.id`)                   |
| `PLATFORM_IP`               | IP publik VPS                                                   |
| `AGENT_TOKEN`               | `openssl rand -hex 32`                                          |
| `AGENT_ASK_TOKEN`           | token acak terpisah untuk `ask` Caddy                           |
| `MINIO_ROOT_USER`           | user admin MinIO                                                |
| `MINIO_ROOT_PASSWORD`       | password admin MinIO                                            |
| `MYSQL_ROOT_PASSWORD`       | password root server MySQL tenant                               |
| `PGDB_POSTGRES_PASSWORD`    | password superuser server PostgreSQL tenant                     |
| `CLOUDFLARE_TUNNEL_TOKEN`   | dari dashboard Cloudflare                                       |

`x-control-plane` membaca satu `.env` di akar repo. `APP_ENV`, `APP_DEBUG`,
`APP_URL`, `DATABASE_URL`, `SESSION_DRIVER`, `CACHE_STORE`, dan
`QUEUE_CONNECTION` diisi langsung oleh Compose, jadi nilai dev di `.env` tidak
dipakai di produksi.

Untuk database yang sudah berisi schema lama, pastikan tabel `migrations`
memuat satu baris baseline (`0000_existing_schema_baseline`) agar dump di
`database/schema/postgres-schema.sql` tidak dimuat ulang.

## 3. Build Control Plane

Binary dikompilasi di host karena glibc harus sama dengan `ubuntu:24.04`; image
hanya memaketkan binary, aset, view, dan storage.

```bash
cd control-plane
npm ci
npm run build
cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/control-plane/*/out/control_plane | head -1)" control-plane
cd ..

docker build -f Dockerfile.control-plane -t stealth-control-plane:local .
```

Node Agent dibangun dari `Dockerfile.agent-rs` oleh Compose:

```bash
docker build -f Dockerfile.agent-rs -t stealth-agent-rs:local .
```

Commit hasil `npm run build` tidak diperlukan; image membaca `public`.

## 4. Cloudflare Tunnel

1. Cloudflare Zero Trust → **Networks → Tunnels → Create a tunnel** → pilih
   **Cloudflared** → beri nama (mis. `paas`).
2. Salin **token** dari halaman install. Token ini mengisi
   `CLOUDFLARE_TUNNEL_TOKEN`.
3. Di tab **Public Hostname**, tambahkan dua entri:

| Subdomain | Domain              | Path | Service                     |
| --------- | ------------------- | ---- | --------------------------- |
| `console` | `<domain>`          | -    | `http://control-plane:3000` |
| `*`       | `<platform-domain>` | -    | `https://caddy:443`         |

Untuk entri wildcard, buka **Additional application settings → TLS** dan aktifkan
**No TLS Verify** (Caddy memakai CA internal, bukan sertifikat publik).

> **`PLATFORM_DOMAIN` harus satu level di bawah zona.** Universal SSL gratis
> hanya mencakup `<domain>` dan `*.<domain>`; nama dua level seperti
> `apps.<domain>` butuh **Total TLS** (Advanced Certificate Manager, berbayar).
> Tanpa sertifikat edge, Cloudflare menolak handshake untuk setiap Service
> (`sslv3 alert handshake failure`, error 552) walaupun container dan Caddy
> sehat.

> **SNI tunnel bukan hostname Service.** Cloudflared membuka koneksi ke
> `https://caddy:443` dan mengirim nama host di URL origin (`caddy`) sebagai TLS
> SNI; hostname publik tetap dikirim di header `Host` dan dipakai Caddy untuk
> memilih route. Karena itu endpoint izin on-demand Caddy juga mengizinkan nama
> `TUNNEL_ORIGIN_HOSTNAME` (default `caddy`). Tanpa izin ini, tunnel menjawab
> `502` dengan `tls: internal error` di log cloudflared.

## 5. Jalankan

```bash
cd /home/ubuntu/paas
docker compose -f docker-compose.production.yml up -d --build
docker compose -f docker-compose.production.yml ps
docker compose -f docker-compose.production.yml logs -f control-plane
```

Cek kesehatan dari host:

```bash
curl -fsS https://console.<domain>/api/health
```

Harapan: `200 {"status":"ok","database":"ok","migrations":"ok"}`.

Lalu buka `https://console.<domain>`.

## 6. Health endpoint

| Proses        | Endpoint          | Catatan                                     |
| ------------- | ----------------- | ------------------------------------------- |
| Control Plane | `GET /api/health` | cek DB + tabel migrasi; 503 kalau gagal     |
| Node Agent    | `GET /v1/health`  | butuh `Authorization: Bearer $AGENT_TOKEN`  |

```bash
docker compose -f docker-compose.production.yml exec -T agent \
  sh -c 'curl -fsS -H "Authorization: Bearer $AGENT_TOKEN" http://127.0.0.1:8081/v1/health'
```

## 7. Console Assistant (opsional)

`/admin/ai-chat` dilayani di dalam Control Plane: loop model, penyimpanan
transkrip, penghitung pemakaian, dan eksekusi tool read-only. Tidak ada container
`ai-chat` terpisah.

Nonaktif secara default. Isi di `.env`, lalu `up -d control-plane worker`:

| Variabel                             | Isi                                                                  |
| ------------------------------------ | -------------------------------------------------------------------- |
| `ADMIN_ASSISTANT_ENABLED`            | `true`                                                               |
| `ADMIN_ASSISTANT_MODEL`              | id model dari katalog provider, mis. `Laudddddd/deepseek-v4.1-flash` |
| `ADMIN_ASSISTANT_PROVIDER_BASE_URL`  | `http://host.docker.internal:20128/v1` bila 9router di host          |
| `ADMIN_ASSISTANT_PROVIDER_API_KEY`   | key provider                                                         |
| `ADMIN_ASSISTANT_DAILY_TOKEN_BUDGET` | batas token per admin per hari (UTC), default `300000`               |

Provider di host dijangkau lewat `extra_hosts: host.docker.internal:host-gateway`.
Jangan membuka port provider ke publik.

### AI Agent (opsional, profil terpisah)

`/dashboard/ai-agent` memakai service Rust `agent-runtime/` yang menjalankan sesi
Codex di worktree terisolasi. Selama `AI_AGENT_RUNTIME_SECRET` kosong, Control
Plane menampilkan notice konfigurasi dan service runtime tidak ikut dijalankan.

Isi di `.env`:

| Variabel                  | Isi                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `AI_AGENT_RUNTIME_SECRET` | string acak minimal 16 karakter; dipakai Control Plane dan runtime untuk HMAC                    |
| `AI_AGENT_CODEX_BASE_URL` | endpoint provider OpenAI-compatible, mis. `http://host.docker.internal:20128/v1` bila 9router di host |
| `AI_AGENT_CODEX_API_KEY`  | key provider                                                                                     |
| `AI_AGENT_CODEX_MODEL`    | id model dari provider; kosong memakai default Codex                                              |
| `AI_AGENT_MAX_SESSIONS`   | sesi aktif per node, default `4`                                                                 |

Runtime ada di profil Compose `ai-agent`, jadi `up` biasa melewatinya:

```bash
docker compose -f docker-compose.production.yml --profile ai-agent up -d --build
```

`AI_AGENT_RUNTIME_URL` sudah default ke `http://ai-agent-runtime:8790`, jadi
tidak perlu diisi selama memakai Compose. Build pertama mengunduh paket npm
Codex dan prompt dari tag yang di-pin di `agent-runtime/Dockerfile`.

Verifikasi:

```bash
docker compose -f docker-compose.production.yml logs --tail=50 control-plane | grep -i assistant
curl -fsS -o /dev/null -w '%{http_code}\n' https://console.<domain>/admin/ai-chat
docker compose -f docker-compose.production.yml --profile ai-agent ps ai-agent-runtime
```

Jendela konteks dan batas output dibaca dari `GET <provider>/v1/models` saat
runtime, jadi mengganti model tidak perlu menebak angka.

## 8. Restart

| Aksi                                   | Harapan                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `docker compose restart control-plane` | Service user tetap jalan (container-nya tidak dikelola Control Plane)                                     |
| `docker compose restart agent`         | Agent menjalankan `Reconcile`: container yang bertahan mendapat network alias dan route Caddy-nya kembali |

Agent juga menjalankan housekeeping saat start (container/image/volume yatim dan
prune cache build mingguan) setelah Reconcile selesai.

## 9. Troubleshooting

| Gejala                                      | Penyebab umum                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| Health `503 database: unavailable`          | `DATABASE_URL` salah, atau `postgres` belum healthy                                  |
| Health `503 migrations: missing`            | `migrate` tidak selesai; cek `logs migrate`                                          |
| Dashboard 502 di Cloudflare                 | Ingress menunjuk `caddy:443`, bukan `control-plane:3000`                             |
| Service user 502                            | Ingress wildcard belum **No TLS Verify**, atau route Caddy belum dibuat (agent down) |
| Sertifikat Caddy gagal                      | `local_certs` hilang dari Caddyfile, atau ingress wildcard memakai verifikasi TLS    |
| `listener address repeated: tcp/:443`       | Caddyfile punya site block; dashboard harus lewat tunnel langsung                    |
| Agent tidak bisa `docker`                   | Socket tidak di-mount, atau container tidak punya akses grup docker                  |
| phpMyAdmin menolak login                    | Bridge `/_sso` harus di grup API; cookie `__Secure-pmaAuth-*` tidak boleh dibungkus  |
| Aset UI 404 setelah deploy                  | `npm run build` belum dijalankan sebelum image dibangun                              |

### X-Real-IP / X-Forwarded-For

Caddy wajib **menimpa** `X-Real-IP` dan `X-Forwarded-For` dengan alamat peer
sebenarnya, bukan meneruskan header dari klien. Tanpa itu, rate limit dan audit
mencatat IP palsu yang dikirim klien. Ini sempat jadi bug (commit `392689f`);
kalau route ditulis ulang, pastikan perilaku ini tetap ada.

## 10. Backup

Backup platform berjalan dari worker lewat Node Agent. Tanpa `S3_*`, hasilnya
disimpan di volume `backups_data` dan diunduh Control Plane. Untuk produksi, isi
`S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, dan
`S3_SECRET_ACCESS_KEY` (MinIO atau S3 lain).

`PLATFORM_DB_CONTAINER` harus sama dengan `container_name` PostgreSQL
(`stealth-postgres`), karena agent menjalankan `pg_dump` lewat `docker exec`.

## 11. Batasan yang diketahui

- Login masih email/password murni. OAuth Google/GitHub belum diimplementasikan
  di Control Plane Rust dan menunggu kredensial provider.
- Custom Domain dengan Cloudflare proxy: verifikasi `PLATFORM_IP` membandingkan A
  record dengan IP VPS, sedangkan domain yang di-proxy Cloudflare menunjuk IP
  Cloudflare. Untuk menguji Custom Domain, gunakan record **DNS only** (grey
  cloud).
- ClamAV tidak dibundel di image agent (database virus butuh ~1 GB RAM/disk).
  Scanner melaporkan ketiadaannya sebagai temuan informasional, bukan kegagalan.
- Container bantu untuk tes lokal (`stealth-test-pg`) **wajib** dipublish ke
  `127.0.0.1`, bukan `0.0.0.0`, karena password-nya konstanta yang tertulis di
  repo dan Redis tanpa auth. Verifikasi dengan `ss -ltn | grep 55432`.

## 12. Perawatan disk

Setiap `docker compose ... up -d --build` meninggalkan build cache. Pada VPS
kecil ini cache sempat mencapai ~25 GB dan mendorong disk ke 85%; prune
mingguan menjaga ruang tetap lega tanpa memperlambat deploy berikutnya secara
berarti:

```
docker builder prune -f --filter until=168h
```

Jadwalkan mingguan (contoh cron untuk user yang ada di grup `docker`):

```
17 4 * * 0 /usr/bin/docker builder prune -f --filter until=168h >/dev/null 2>&1
```

Jangan prune volume secara buta: volume database bisa sedang tidak terpasang
ketika Service berhenti, dan `docker volume prune` akan menghapusnya. Untuk
log sistem, `sudo journalctl --vacuum-size=200M` dan `sudo apt-get clean`
membebaskan beberapa GB lagi.
