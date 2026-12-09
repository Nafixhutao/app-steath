# Deploy to one VPS

This runbook installs the whole platform on one VPS with Docker Compose and a Cloudflare Tunnel. No public port is opened: the only way in is the tunnel, and the only process holding the Docker socket is the Node Agent.

## Deployment shape

```
Cloudflare (public TLS)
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

- `migrate` runs once per `up` with `./control-plane migrate --force`, takes a PostgreSQL advisory lock, then exits. The Control Plane, worker, and scheduler wait for `service_completed_successfully`.
- The Control Plane does **not** hold the Docker socket. It calls the Node Agent at `http://agent:8081` with a bearer token.
- Caddy has no site block in the Caddyfile. The Node Agent creates the `:443` server through the admin API and rewrites the route on every Deploy. Because Caddy rejects two servers on the same listener, the dashboard does not go through Caddy: the tunnel points it straight at the Control Plane.
- Tenant Databases and Buckets live in the shared servers (`stealth-pgdb`, `stealth-mysql`, `stealth-minio`, `stealth-pma`). See ADR-0012 and ADR-0013.

## 1. Prerequisites on the VPS

Ubuntu 24.04, Docker 27+, Compose v2.20+ (needs `service_completed_successfully`), Rust 1.100+ and Node 24 to build the binary and assets on the host.

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"
newgrp docker
docker compose version
```

## 2. Code and env

```bash
mkdir -p /home/ubuntu/paas
cd /home/ubuntu/paas
# copy the repo (git clone, rsync, or scp)
```

One env file at the repo root, `.env`, holds the framework defaults (`APP_KEY`, session/cache/queue driver, `APP_URL`) as well as the production secrets. Copy it from `.env.example` then fill `APP_KEY` with `openssl rand -base64 32`.

Never overwrite `.env` on the server with `.env.example`; it holds real secrets.

The minimum values to fill:

| Key                         | Example                                                         |
| --------------------------- | --------------------------------------------------------------- |
| `APP_URL`                   | `https://console.<domain>`                                      |
| `POSTGRES_PASSWORD`         | a random password                                               |
| `DATABASE_URL`              | `postgres://stealth:<password>@postgres:5432/stealth_hosting`   |
| `ENV_ENCRYPTION_KEY`        | 32 bytes base64 or 64 hex                                       |
| `PLATFORM_ADMIN_EMAILS`     | admin emails, comma separated                                   |
| `PLATFORM_DOMAIN`           | `<domain>` (one level, e.g. `cherome.my.id`)                    |
| `PLATFORM_IP`               | the VPS public IP                                               |
| `AGENT_TOKEN`               | `openssl rand -hex 32`                                          |
| `AGENT_ASK_TOKEN`           | a separate random token for the Caddy `ask`                     |
| `MINIO_ROOT_USER`           | the MinIO admin user                                            |
| `MINIO_ROOT_PASSWORD`       | the MinIO admin password                                        |
| `MYSQL_ROOT_PASSWORD`       | the root password of the tenant MySQL server                    |
| `PGDB_POSTGRES_PASSWORD`    | the superuser password of the tenant PostgreSQL server          |
| `CLOUDFLARE_TUNNEL_TOKEN`   | from the Cloudflare dashboard                                   |

`x-control-plane` reads a single `.env` at the repo root. `APP_ENV`, `APP_DEBUG`, `APP_URL`, `DATABASE_URL`, `SESSION_DRIVER`, `CACHE_STORE`, and `QUEUE_CONNECTION` are set directly by Compose, so the dev values in `.env` are not used in production.

For a database that already holds an old schema, make sure the `migrations` table holds one baseline row (`0000_existing_schema_baseline`) so the dump in `database/schema/postgres-schema.sql` is not loaded again.

## 3. Build the Control Plane

The binary is compiled on the host because glibc has to match `ubuntu:24.04`; the image only packages the binary, assets, views, and storage.

```bash
npm ci
npm run build
cargo build --release
cp "$(ls -t /home/ubuntu/.cargo/build/laravel-rust/release/build/control-plane/*/out/control_plane | head -1)" control-plane

docker build -f Dockerfile.control-plane -t stealth-control-plane:local .
```

The Node Agent is built from `Dockerfile.agent-rs` by Compose:

```bash
docker build -f Dockerfile.agent-rs -t stealth-agent-rs:local .
```

Committing the `npm run build` output is not needed; the image reads `public`.

## 4. Cloudflare Tunnel

1. Cloudflare Zero Trust → **Networks → Tunnels → Create a tunnel** → pick **Cloudflared** → give it a name (e.g. `paas`).
2. Copy the **token** from the install page. This token fills `CLOUDFLARE_TUNNEL_TOKEN`.
3. On the **Public Hostname** tab, add two entries:

| Subdomain | Domain              | Path | Service                     |
| --------- | ------------------- | ---- | --------------------------- |
| `console` | `<domain>`          | -    | `http://control-plane:3000` |
| `*`       | `<platform-domain>` | -    | `https://caddy:443`         |

For the wildcard entry, open **Additional application settings → TLS** and enable **No TLS Verify** (Caddy uses an internal CA, not a public certificate).

> **`PLATFORM_DOMAIN` must be one level below the zone.** Free Universal SSL only covers `<domain>` and `*.<domain>`; a two-level name like `apps.<domain>` needs **Total TLS** (Advanced Certificate Manager, paid). Without an edge certificate, Cloudflare rejects the handshake for every Service (`sslv3 alert handshake failure`, error 552) even though the container and Caddy are healthy.

> **The tunnel SNI is not the Service hostname.** Cloudflared opens the connection to `https://caddy:443` and sends the host name in the origin URL (`caddy`) as the TLS SNI; the public hostname is still sent in the `Host` header and used by Caddy to pick the route. That is why Caddy's on-demand permission endpoint also allows the `TUNNEL_ORIGIN_HOSTNAME` name (default `caddy`). Without that permission, the tunnel answers `502` with `tls: internal error` in the cloudflared log.

## 5. Run

```bash
cd /home/ubuntu/paas
docker compose -f docker-compose.production.yml up -d --build
docker compose -f docker-compose.production.yml ps
docker compose -f docker-compose.production.yml logs -f control-plane
```

Check health from the host:

```bash
curl -fsS https://console.<domain>/api/health
```

Expected: `200 {"status":"ok","database":"ok","migrations":"ok"}`.

Then open `https://console.<domain>`.

## 6. Health endpoint

| Process       | Endpoint          | Notes                                        |
| ------------- | ----------------- | -------------------------------------------- |
| Control Plane | `GET /api/health` | checks the DB + migrations table; 503 on failure |
| Node Agent    | `GET /v1/health`  | needs `Authorization: Bearer $AGENT_TOKEN`    |

```bash
docker compose -f docker-compose.production.yml exec -T agent \
  sh -c 'curl -fsS -H "Authorization: Bearer $AGENT_TOKEN" http://127.0.0.1:8081/v1/health'
```

## 7. Console Assistant (optional)

`/admin/ai-chat` is served inside the Control Plane: the model loop, transcript storage, usage counter, and read-only tool execution. There is no separate `ai-chat` container.

Disabled by default. Fill it in `.env`, then `up -d control-plane worker`:

| Variable                             | Value                                                                 |
| ------------------------------------ | --------------------------------------------------------------------- |
| `ADMIN_ASSISTANT_ENABLED`            | `true`                                                                |
| `ADMIN_ASSISTANT_MODEL`              | a model id from the provider catalog, e.g. `Laudddddd/deepseek-v4.1-flash` |
| `ADMIN_ASSISTANT_PROVIDER_BASE_URL`  | `http://host.docker.internal:20128/v1` when 9router runs on the host   |
| `ADMIN_ASSISTANT_PROVIDER_API_KEY`   | the provider key                                                      |
| `ADMIN_ASSISTANT_DAILY_TOKEN_BUDGET` | token cap per admin per day (UTC), default `300000`                   |

A provider on the host is reached through `extra_hosts: host.docker.internal:host-gateway`. Do not open the provider port to the public.

### AI Agent (optional, separate profile)

`/dashboard/ai-agent` uses the Rust service `agent-runtime/`, which runs Codex sessions in isolated worktrees. While `AI_AGENT_RUNTIME_SECRET` is empty, the Control Plane shows a configuration notice and the runtime service is not started.

Fill in `.env`:

| Variable                  | Value                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| `AI_AGENT_RUNTIME_SECRET` | a random string of at least 16 characters; used by the Control Plane and the runtime for HMAC      |
| `AI_AGENT_CODEX_BASE_URL` | an OpenAI-compatible provider endpoint, e.g. `http://host.docker.internal:20128/v1` when 9router runs on the host |
| `AI_AGENT_CODEX_API_KEY`  | the provider key                                                                                  |
| `AI_AGENT_CODEX_MODEL`    | a model id from the provider; empty uses the Codex default                                        |
| `AI_AGENT_MAX_SESSIONS`   | active sessions per node, default `4`                                                             |

The runtime is in the `ai-agent` Compose profile, so a normal `up` skips it:

```bash
docker compose -f docker-compose.production.yml --profile ai-agent up -d --build
```

`AI_AGENT_RUNTIME_URL` already defaults to `http://ai-agent-runtime:8790`, so it needs no value while using Compose. The first build downloads the Codex npm package and the prompt from the tag pinned in `agent-runtime/Dockerfile`.

Verify:

```bash
docker compose -f docker-compose.production.yml logs --tail=50 control-plane | grep -i assistant
curl -fsS -o /dev/null -w '%{http_code}\n' https://console.<domain>/admin/ai-chat
docker compose -f docker-compose.production.yml --profile ai-agent ps ai-agent-runtime
```

The context window and output limit are read from `GET <provider>/v1/models` at runtime, so switching models needs no guessed numbers.

## 8. Restart

| Action                                 | Expected                                                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `docker compose restart control-plane` | User Services keep running (their containers are not managed by the Control Plane)                        |
| `docker compose restart agent`         | The Agent runs `Reconcile`: surviving containers get their network alias and Caddy route back              |

The Agent also runs housekeeping at start (orphan containers/images/volumes and a weekly build cache prune) after Reconcile finishes.

## 9. Troubleshooting

| Symptom                                     | Common cause                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------- |
| Health `503 database: unavailable`          | wrong `DATABASE_URL`, or `postgres` is not healthy yet                                 |
| Health `503 migrations: missing`            | `migrate` did not finish; check `logs migrate`                                         |
| Dashboard 502 at Cloudflare                 | the ingress points at `caddy:443`, not `control-plane:3000`                            |
| User Service 502                            | the wildcard ingress lacks **No TLS Verify**, or the Caddy route was not created (agent down) |
| Caddy certificate failure                   | `local_certs` is missing from the Caddyfile, or the wildcard ingress uses TLS verification |
| `listener address repeated: tcp/:443`       | the Caddyfile has a site block; the dashboard must go through the tunnel directly       |
| Agent cannot run `docker`                   | the socket is not mounted, or the container has no docker group access                  |
| phpMyAdmin rejects the login                | the `/_sso` bridge must be in the API group; the `__Secure-pmaAuth-*` cookie must not be wrapped |
| UI assets 404 after a deploy                | `npm run build` was not run before the image was built                                  |

### X-Real-IP / X-Forwarded-For

Caddy must **overwrite** `X-Real-IP` and `X-Forwarded-For` with the real peer address, not forward the client's header. Without that, rate limiting and auditing record a fake IP sent by the client. This was a bug once (commit `392689f`); if the route is rewritten, make sure this behavior stays.

## 10. Backup

Platform backups run from the worker through the Node Agent. Without `S3_*`, the result is stored in the `backups_data` volume and downloaded by the Control Plane. For production, fill `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` (MinIO or another S3).

`PLATFORM_DB_CONTAINER` must match the PostgreSQL `container_name` (`stealth-postgres`), because the agent runs `pg_dump` through `docker exec`.

## 11. Known limitations

- Login is still plain email/password. Google/GitHub OAuth is not implemented in the Rust Control Plane yet and waits on provider credentials.
- Custom Domains with the Cloudflare proxy: `PLATFORM_IP` verification compares the A record with the VPS IP, while a Cloudflare-proxied domain points at a Cloudflare IP. To test a Custom Domain, use a **DNS only** record (grey cloud).
- ClamAV is not bundled in the agent image (a virus database needs ~1 GB RAM/disk). The scanner reports its absence as an informational finding, not a failure.
- The helper container for local tests (`stealth-test-pg`) **must** be published to `127.0.0.1`, not `0.0.0.0`, because its password is a constant written in the repo and Redis has no auth. Verify with `ss -ltn | grep 55432`.

## 12. Disk housekeeping

Every `docker compose ... up -d --build` leaves build cache behind. On this small VPS the cache once reached ~25 GB and pushed the disk to 85%; a weekly prune keeps the space comfortable without noticeably slowing the next deploy:

```
docker builder prune -f --filter until=168h
```

Schedule it weekly (example cron for a user in the `docker` group):

```
17 4 * * 0 /usr/bin/docker builder prune -f --filter until=168h >/dev/null 2>&1
```

Do not prune volumes blindly: a database volume may be detached while a Service is stopped, and `docker volume prune` will delete it. For system logs, `sudo journalctl --vacuum-size=200M` and `sudo apt-get clean` free a few more GB.
