# agent-runtime

Service Rust yang menjalankan sesi Codex untuk `/dashboard/ai-agent`. Satu proses
per node memegang semua sesi: bare mirror per repository, satu `git worktree` per
sesi, dan satu proses `codex app-server` per turn.

## Menjalankan lokal

```bash
export AGENT_RUNTIME_SECRET=$(openssl rand -hex 32)
export AGENT_RUNTIME_DATA_DIR=/tmp/stealth-agent
export AGENT_RUNTIME_LISTEN=127.0.0.1:8891
export AGENT_RUNTIME_CODEX_BASE_URL=http://127.0.0.1:20128/v1
export AGENT_RUNTIME_CODEX_API_KEY=...
export AGENT_RUNTIME_CODEX_MODEL=...
cargo run
```

Control Plane harus memakai `AI_AGENT_RUNTIME_URL` dan
`AI_AGENT_RUNTIME_SECRET` yang sama. Halaman akan menampilkan notice setup bila
keduanya kosong.

Model dari provider kustom tidak ada di katalog bawaan Codex, jadi Codex
mengeluarkan warning "Defaulting to fallback metadata" setiap turn. Runtime
menulis `$CODEX_HOME/model-catalog.json` dari prompt Codex yang ditunjuk
`AGENT_RUNTIME_CODEX_BASE_INSTRUCTIONS` (default
`/usr/local/share/stealth/codex-base-instructions.md`, diisi Dockerfile dari tag
Codex yang di-pin) dan mendaftarkannya lewat `model_catalog_json`. Bila file
prompt tidak ada, runtime tetap berjalan dengan metadata fallback.

## API

Semua route kecuali `/health` memakai HMAC-SHA256 atas
`timestamp.method.path` (header `x-agent-timestamp` dan `x-agent-signature`,
toleransi 300 detik).

| Method     | Path                                              | Keterangan                                        |
| ---------- | ------------------------------------------------- | ------------------------------------------------- |
| GET        | `/health`                                         | liveness, tanpa autentikasi                       |
| GET        | `/v1/info`                                        | versi Codex dan kapasitas sesi                    |
| GET        | `/v1/sessions?organizationId=`                    | daftar sesi milik Organization                    |
| POST       | `/v1/sessions`                                    | buat sesi; workspace disiapkan asinkron           |
| GET/DELETE | `/v1/sessions/{id}?organizationId=`               | detail / hapus sesi                               |
| POST       | `/v1/sessions/{id}/prompt`                        | mulai satu turn                                   |
| POST       | `/v1/sessions/{id}/interrupt`                     | `turn/interrupt`, lalu SIGTERM/SIGKILL bila perlu |
| GET        | `/v1/sessions/{id}/events?organizationId=&after=` | NDJSON dengan replay                              |
| GET        | `/v1/sessions/{id}/diff?organizationId=`          | patch worktree terhadap base SHA                  |

`events` mengirim frame yang sudah tersimpan setelah `after`, lalu melanjutkan
stream langsung. Klien yang menyambung ulang dengan `after=<seq terakhir>` tidak
kehilangan atau menggandakan frame.

## Transport Codex

Setiap turn membuka `codex app-server` dan berbicara JSON-RPC newline-delimited
di stdio, sama seperti klien resmi Codex dan Orca: `initialize`, lalu
`thread/start` (atau `thread/resume` untuk percakapan yang sudah ada), lalu
`turn/start`. Notification `item/completed`, `thread/tokenUsage/updated`, dan
`turn/completed` diterjemahkan ke frame runtime. Thread id disimpan di
`session.json`, jadi turn berikutnya me-resume rollout Codex yang sama walau
proses app-server sebelumnya sudah berhenti. Interrupt memakai RPC
`turn/interrupt` terlebih dahulu; process-group signal hanya fallback bila server
tidak menjawab. Approval dimatikan lewat `approvalPolicy: "never"` dan sandbox
`danger-full-access`, jadi container tetap menjadi satu-satunya sandbox.

## Pengujian

```bash
cargo test --locked --all-targets
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```
