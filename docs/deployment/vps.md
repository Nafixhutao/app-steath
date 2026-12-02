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
  postgres  control-plane  worker  agent  caddy
                                    |
                                    +- /var/run/docker.sock
```

- `migrate` jalan sekali per `up`, mengambil advisory lock PostgreSQL, lalu
  keluar. `control-plane` dan `worker` menunggu `service_completed_successfully`.
- Control Plane **tidak** memegang Docker socket. Ia memanggil Node Agent lewat
  `http://agent:8081` dengan bearer token.
- Caddy tidak punya site block di Caddyfile. Node Agent membuat server `:443`
  lewat admin API dan menulis ulang route setiap Deploy. Karena Caddy menolak dua
  server pada listener yang sama, dashboard tidak lewat Caddy: tunnel
  mengarahkannya langsung ke Control Plane.

## 1. Prasyarat di VPS

Ubuntu 22.04/24.04, Docker 27+, Compose v2.20+ (butuh
`service_completed_successfully`).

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

Salin `.env.production` ke `/home/ubuntu/paas/.env`:

```bash
scp -P <port> .env.production <user>@<vps>:/home/ubuntu/paas/.env
chmod 600 /home/ubuntu/paas/.env
```

`.env` wajib berisi minimal:

| Key                           | Contoh                                                          |
| ----------------------------- | --------------------------------------------------------------- |
| `DATABASE_URL`                | `postgresql://stealth:<password>@postgres:5432/stealth_hosting` |
| `POSTGRES_PASSWORD`           | password yang sama dengan di `DATABASE_URL`                     |
| `BETTER_AUTH_SECRET`          | 32+ karakter acak                                               |
| `BETTER_AUTH_URL`             | `https://console.<domain>`                                      |
| `NEXT_PUBLIC_BETTER_AUTH_URL` | sama; **di-inline saat build**                                  |
| `ENV_ENCRYPTION_KEY`          | 32 byte base64 atau 64 hex                                      |
| `AGENT_TOKEN`                 | token acak                                                      |
| `AGENT_BASE_URL`              | `http://agent:8081`                                             |
| `PLATFORM_DOMAIN`             | `<domain>` (satu level, mis. `cherome.my.id`)                   |
| `CLOUDFLARE_TUNNEL_TOKEN`     | dari dashboard Cloudflare                                       |

`scripts/wizard-vps.sh` membuat nilai acak dan menulis `.env.production`.

> `NEXT_PUBLIC_BETTER_AUTH_URL` masuk ke bundle browser saat `docker build`.
> Kalau domain berubah, image harus di-build ulang:
> `docker compose -f docker-compose.production.yml build --no-cache control-plane`.

## 3. Cloudflare Tunnel

1. Cloudflare Zero Trust -> **Networks -> Tunnels -> Create a tunnel** -> pilih
   **Cloudflared** -> beri nama (mis. `paas`).
2. Salin **token** dari halaman install. Token ini mengisi
   `CLOUDFLARE_TUNNEL_TOKEN`.
3. Di tab **Public Hostname**, tambahkan dua entri:

| Subdomain | Domain              | Path | Service                     |
| --------- | ------------------- | ---- | --------------------------- |
| `console` | `<domain>`          | -    | `http://control-plane:3000` |
| `*`       | `<platform-domain>` | -    | `https://caddy:443`         |

Untuk entri wildcard, buka **Additional application settings -> TLS** dan aktifkan
**No TLS Verify** (Caddy memakai CA internal, bukan sertifikat publik).

Cloudflare membuat CNAME `console` dan `*.<platform-domain>` otomatis. Tidak ada
A record ke IP VPS, jadi port 80/443 di VPS tetap tertutup.

> **`PLATFORM_DOMAIN` harus satu level di bawah zona.** Universal SSL gratis
> hanya mencakup `<domain>` dan `*.<domain>`; nama dua level seperti
> `apps.<domain>` butuh **Total TLS** (Advanced Certificate Manager, berbayar).
> Tanpa sertifikat edge, Cloudflare menolak handshake untuk setiap Service
> (`sslv3 alert handshake failure`, error 552) walaupun container dan Caddy
> sehat. Jadi pakai `PLATFORM_DOMAIN="<domain>"`, bukan `"apps.<domain>"`.
> Kalau wildcard `<domain>` sudah dipakai tunnel lain, entri eksplisit di DNS
> tetap menang, sehingga hostname yang sudah ada tidak terganggu.

> **SNI tunnel bukan hostname Service.** Cloudflared membuka koneksi ke
> `https://caddy:443` dan mengirim nama host di URL origin (`caddy`) sebagai TLS
> SNI; hostname publik tetap dikirim di header `Host` dan dipakai Caddy untuk
> memilih route. Karena itu endpoint izin on-demand Caddy juga mengizinkan nama
> `TUNNEL_ORIGIN_HOSTNAME` (default `caddy`). Tanpa izin ini, tunnel menjawab
> `502` dengan `tls: internal error` di log cloudflared.

## 4. Jalankan

```bash
cd /home/ubuntu/paas
docker compose -f docker-compose.production.yml up -d --build
docker compose -f docker-compose.production.yml ps
docker compose -f docker-compose.production.yml logs -f control-plane
```

Cek kesehatan:

```bash
docker compose -f docker-compose.production.yml exec -T control-plane \
  node -e "fetch('http://127.0.0.1:3000/api/health').then(async r=>{console.log(r.status,await r.text())})"
```

Harapan: `200 {"status":"ok","database":"ok","migrations":"ok"}`.

Lalu buka `https://console.<domain>`.

## 5. Health endpoint

| Proses        | Endpoint          | Catatan                                    |
| ------------- | ----------------- | ------------------------------------------ |
| Control Plane | `GET /api/health` | cek DB + tabel migrasi; 503 kalau gagal    |
| Node Agent    | `GET /v1/health`  | butuh `Authorization: Bearer $AGENT_TOKEN` |

```bash
docker compose -f docker-compose.production.yml exec -T control-plane \
  node -e "fetch('http://agent:8081/v1/health',{headers:{authorization:'Bearer '+process.env.AGENT_TOKEN}}).then(async r=>console.log(r.status,await r.text()))"
```

## 5b. Console Assistant (opsional)

`/admin/ai-chat` dilayani oleh dua proses: Control Plane (sesi admin, orkestrasi
stream, redaksi, penegakan budget) dan container `ai-chat` (loop model Rust,
penyimpanan transkrip, penghitung pemakaian, dan baris provider). Agent memegang
kredensial provider; Control Plane tidak. Tool read-only dijalankan langsung di
container `ai-chat` terhadap PostgreSQL yang sama; `POST
/api/internal/assistant/tool` yang ditandatangani HMAC hanya fallback bila
implementasi lokal gagal.

Nonaktif secara default. Isi di `.env` lalu `up -d --build control-plane ai-chat`:

| Variabel                             | Isi                                                                  |
| ------------------------------------ | -------------------------------------------------------------------- |
| `ADMIN_ASSISTANT_ENABLED`            | `true`                                                               |
| `ADMIN_ASSISTANT_MODEL`              | id model dari katalog provider, mis. `Laudddddd/deepseek-v4.1-flash` |
| `ADMIN_ASSISTANT_PROVIDER_BASE_URL`  | `http://host.docker.internal:20128/v1` bila 9router di host          |
| `ADMIN_ASSISTANT_PROVIDER_API_KEY`   | key provider                                                         |
| `ADMIN_ASSISTANT_INTERNAL_SECRET`    | `openssl rand -hex 32`; harus sama di kedua container                |
| `ADMIN_ASSISTANT_DAILY_TOKEN_BUDGET` | batas token per admin per hari (UTC), default `300000`               |

Provider di host dijangkau lewat `extra_hosts: host.docker.internal:host-gateway`
yang sudah ada di service `ai-chat`. Jangan membuka port 8082 ke host: hanya
Control Plane yang perlu menghubunginya.

Verifikasi:

```bash
docker compose -f docker-compose.production.yml exec -T ai-chat \
  curl -fsS http://127.0.0.1:8082/health
# {"model":"...","status":"ok"}

docker compose -f docker-compose.production.yml logs --tail=50 ai-chat
```

Jendela konteks dan batas output dibaca dari `GET <provider>/v1/models` saat
runtime, jadi mengganti `ADMIN_ASSISTANT_MODEL` tidak perlu menebak angka.
Percakapan yang lebih panjang dari jendela model diringkas oleh model menjadi
checkpoint sebelum giliran lama dibuang; pemangkasan biasa hanya fallback bila
panggilan ringkasan gagal. UI menampilkan pemakaian konteks dari
`usage.prompt_tokens` yang benar-benar dilaporkan provider.

## 5c. AI Agent (opsional)

`/dashboard/ai-agent` adalah halaman Agent Coding. Control Plane hanya
memverifikasi sesi Organization lalu memanggil container `ai-agent-runtime` lewat
HTTP internal bertanda tangan HMAC; browser menerima NDJSON lewat proxy Next.js.
Container runtime memegang `git` dan Codex CLI, menyimpan satu bare mirror per
repository dan satu `git worktree` per sesi di volume `agent_runtime_data`, dan
tidak memegang Docker socket maupun kredensial platform.

Isi di `.env` lalu `up -d --build control-plane ai-agent-runtime`:

| Variabel                  | Isi                                                                |
| ------------------------- | ------------------------------------------------------------------ |
| `AI_AGENT_RUNTIME_SECRET` | `openssl rand -hex 32`; harus sama di Control Plane dan runtime    |
| `AI_AGENT_CODEX_BASE_URL` | endpoint provider yang mendukung OpenAI **Responses** API          |
| `AI_AGENT_CODEX_API_KEY`  | key provider; dibaca Codex dari environment, tidak ditulis ke disk |
| `AI_AGENT_CODEX_MODEL`    | id model yang dikenal provider                                     |
| `AI_AGENT_MAX_SESSIONS`   | jumlah sesi aktif bersamaan; default `4`                           |

Codex 0.172 menghapus `wire_api = "chat"`, jadi provider harus melayani
`/v1/responses`. Runtime menulis `CODEX_HOME/config.toml` sendiri lalu
menjalankan `codex app-server` di dalam worktree dan berbicara JSON-RPC:
`initialize`, `thread/start`/`thread/resume`, `turn/start`. Approval dimatikan
lewat `approvalPolicy: "never"` dan sandbox `danger-full-access` karena container
runtime adalah sandbox-nya: jangan mount path host ke container ini.

Model kustom otomatis mendapat entri `model-catalog.json` yang dibangun dari
prompt Codex di image (tag versi di-pin), jadi warning "Defaulting to fallback
metadata" tidak lagi muncul. Override path prompt dengan
`AGENT_RUNTIME_CODEX_BASE_INSTRUCTIONS` bila image memakai prompt lain.

Verifikasi:

```bash
docker compose -f docker-compose.production.yml ps ai-agent-runtime
# healthy; log: agent-runtime: listening on 0.0.0.0:8790 (codex: codex-cli 0.172.0)

docker compose -f docker-compose.production.yml logs --tail=50 ai-agent-runtime
```

Transkrip setiap sesi ada di `<volume>/sessions/<id>/events.jsonl` dan tetap
disimpan setelah sesi dihapus (worktree-nya yang dibuang). Sesi yang macet di
`working` bisa dihentikan dari UI; interrupt memakai RPC `turn/interrupt`, lalu
SIGTERM ke process group Codex dan SIGKILL setelah grace period bila server tidak
menjawab.

## 6. Restart

| Aksi                                   | Harapan                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `docker compose restart control-plane` | Service user tetap jalan (container-nya tidak dikelola Control Plane)                                     |
| `docker compose restart agent`         | Agent menjalankan `Reconcile`: container yang bertahan mendapat network alias dan route Caddy-nya kembali |

Agent juga menjalankan housekeeping saat start (container/image/volume yatim dan
prune cache build mingguan) setelah Reconcile selesai.

## 7. Troubleshooting

| Gejala                                             | Penyebab umum                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `migrate` exit 1 `ENOENT /app/database/migrations` | Image dibuild tanpa folder `database/`                                               |
| Health `503 database: unavailable`                 | `DATABASE_URL` salah, atau `postgres` belum healthy                                  |
| Health `503 migrations: missing`                   | `migrate` tidak selesai; cek `logs migrate`                                          |
| Dashboard 502 di Cloudflare                        | Ingress menunjuk `caddy:443`, bukan `control-plane:3000`                             |
| Service user 502                                   | Ingress wildcard belum **No TLS Verify**, atau route Caddy belum dibuat (agent down) |
| Sertifikat Caddy gagal                             | `local_certs` hilang dari Caddyfile produksi                                         |
| `listener address repeated: tcp/:443`              | Caddyfile punya site block; dashboard harus lewat tunnel langsung                    |
| Agent tidak bisa `docker`                          | Socket tidak di-mount, atau user container tidak punya akses grup docker             |

### X-Real-IP / X-Forwarded-For

Caddy wajib **menimpa** `X-Real-IP` dan `X-Forwarded-For` dengan alamat peer
sebenarnya, bukan meneruskan header dari klien. Tanpa itu, rate limit dan audit
mencatat IP palsu yang dikirim klien. Ini sempat jadi bug (commit `392689f`);
kalau route ditulis ulang, pastikan perilaku ini tetap ada.

## 8. Backup

Backup platform berjalan dari worker lewat Node Agent. Tanpa `S3_*`, hasilnya
disimpan di volume `agent_work` dan diunduh Control Plane. Untuk produksi, isi
`S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, dan
`S3_SECRET_ACCESS_KEY` (RustFS/MinIO atau S3 lain).

`PLATFORM_DB_CONTAINER` harus sama dengan `container_name` PostgreSQL
(`stealth-postgres`), karena agent menjalankan `pg_dump` lewat `docker exec`.

## 9. Batasan yang diketahui

- Kredensial Google/GitHub disimpan lewat **Admin → Settings → Sign-in providers**
  dan dibaca better-auth saat Control Plane start, jadi perubahan berlaku setelah
  `docker compose restart control-plane`. Callback URL yang didaftarkan di
  provider harus cocok dengan yang tampil di panel:
  `https://<domain-console>/api/auth/callback/{github,google}`. Secret tersimpan
  terenkripsi dengan `ENV_ENCRYPTION_KEY`; menghapus barisnya (tombol Remove di
  panel) mengembalikan tombol login ke status "Coming soon" setelah restart.
- Custom Domain dengan Cloudflare proxy: verifikasi `PLATFORM_IP` membandingkan A
  record dengan IP VPS, sedangkan domain yang di-proxy Cloudflare menunjuk IP
  Cloudflare. Untuk menguji Custom Domain, gunakan record **DNS only** (grey
  cloud) atau lewati uji ini.
- ClamAV tidak dibundel di image agent (database virus butuh ~1 GB RAM/disk).
  Scanner melaporkan ketiadaannya sebagai temuan informasional, bukan kegagalan.
- Container bantu untuk tes lokal (`stealth-test-postgres`, `stealth-test-redis`)
  **wajib** dipublish ke `127.0.0.1`, bukan `0.0.0.0`. Password-nya konstanta yang
  tertulis di repo dan Redis tanpa auth, jadi binding ke semua interface sama
  dengan menyerahkan database dan Redis ke jaringan. Kalau dibuat dengan
  `docker run`, tulis `-p 127.0.0.1:5432:5432` / `-p 127.0.0.1:6379:6379`, dan
  jangan pakai `--rm` supaya datanya tidak hilang saat container berhenti.
  Verifikasi dengan `ss -ltn | grep -E '5432|6379'`: alamatnya harus `127.0.0.1`.

## 10. Perawatan disk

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
