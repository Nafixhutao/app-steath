# Studi openai/codex, putaran 2 — gap yang belum ditutup

Sumber: `https://github.com/openai/codex`, clone di `/tmp/opencode/codex`,
commit `33aab1f` (2026-12-01). Metode: lima pembacaan paralel pada area berbeda
(permukaan tool, loop model, perakitan konteks, persistensi/observability,
safety/izin), lalu klaim kunci diverifikasi ulang langsung ke file sumbernya.
Setiap fakta di bawah menyertakan `path:line` di repo Codex.

Putaran pertama (`README.md`) menghasilkan P1–P5. Dokumen ini menjawab pertanyaan
berikutnya: **apa yang masih membedakan agent kita dari agent yang benar-benar
matang, dan mana yang layak dibayar?**

---

## 1. Ringkasan

Lima area, satu pola yang berulang: **Codex tidak menaruh kepercayaan pada model
maupun pada satu lapisan.** Setiap invariant punya penegak di lapisan yang tidak
bisa dibujuk model — kernel untuk filesystem, database untuk read-only, tipe
untuk retry, dan registry untuk nama tool.

Tiga hal yang paling menonjol dan belum kita miliki:

1. **Batas read-only kita masih sopan-santun, bukan penegakan.** Tool berjalan di
   koneksi PostgreSQL yang sama dengan penulisan storage. Tidak ada
   `default_transaction_read_only`, tidak ada `statement_timeout`.
2. **Argumen tool yang salah tipe diam-diam menjadi default.** `"limit": "10"`
   berubah menjadi limit 25, bukan error. Model tidak pernah tahu ia salah.
3. **Loop agent tidak punya tes berperilaku.** Tes Rust kita menguji fungsi murni;
   tidak ada provider palsu yang menjalankan `run()` end-to-end.

---

## 2. Fakta terverifikasi per area

### 2.1 Permukaan tool

| #   | Fakta                                                                                                                               | Bukti                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | Spec tool adalah objek bertipe (`ToolSpec`/`ToolDefinition`) dengan subset JSON Schema, bukan JSON bebas                            | `codex-rs/tools/src/tool_spec.rs:19-55`, `tools/src/tool_definition.rs:6-13`              |
| 2   | Registry `IndexMap<ToolName, RegisteredTool>`; nama yang ditolak policy dilewati diam-diam, duplikat built-in memicu panic di debug | `core/src/tools/registry.rs:551-581`, `624-638`                                           |
| 3   | Nama adalah `(namespace, name)`; tool MCP disanitasi, diberi hash saat collision, dipotong 128 byte                                 | `protocol/src/tool_name.rs:7-51`, `codex-mcp/src/tools.rs:126-275`                        |
| 4   | Paralelisme **opt-in per tool** dan default `false`; hasil dikumpulkan `FuturesOrdered` dan masuk history sesuai urutan call        | `tools/src/tool_executor.rs:135-137`, `core/src/session/turn.rs:3568-3582`, `4035-4039`   |
| 5   | Error tool hanya dua cabang: `RespondToModel` (kembali ke model) dan `Fatal` (mematikan turn)                                       | `tools/src/function_call_error.rs:3-10`, `core/src/tools/parallel.rs:184-187`             |
| 6   | Tidak ada validator schema terpusat; tiap handler mem-parse argumennya sendiri                                                      | `core/src/tools/router.rs:318-324`                                                        |
| 7   | Pemotongan output dilakukan sekali di batas history, dengan header yang menyebut jumlah token asli dan total baris                  | `core/src/context_manager/history.rs:813-829`, `utils/output-truncation/src/lib.rs:63-78` |
| 8   | Approval berada di orchestrator, bukan di handler; `Forbidden` ditolak sebelum eksekusi                                             | `core/src/tools/orchestrator.rs:156-210`                                                  |

### 2.2 Loop model dan provider

| #   | Fakta                                                                                                                                 | Bukti                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | Body request bersifat stateless dan cache-oriented: `store:false`, `stream:true`, `prompt_cache_key`, ID item deterministik           | `core/src/client.rs:1343-1406`, `thread-context-ids/src/lib.rs:45-68`        |
| 2   | `previous_response_id` hanya ada di jalur WebSocket; HTTP selalu membangun ulang prompt dari history                                  | `core/src/client.rs:2566-2605`, `core-api/src/common.rs:408-437`             |
| 3   | Parser SSE permisif: baris rusak dilewati, event tak dikenal diabaikan, hanya event selesai/error yang mengakhiri loop                | `codex-api/src/sse/responses.rs:614-705`                                     |
| 4   | Tool call baru dianggap ada saat item selesai, bukan saat delta argumen                                                               | `core/src/stream_events_utils.rs:361-422`                                    |
| 5   | Retry terbagi dua: 4 percobaan sebelum stream, 5 percobaan setelah handshake; taksonomi `Never/ServerDirected/Backoff/FallBackToHttp` | `codex-api/src/endpoint/session.rs:139-152`, `protocol/src/error.rs:481-559` |
| 6   | `Retry-After` disimpan sebagai **deadline absolut** sejak diterima, bukan durasi yang bisa ter-reset                                  | `http-client/src/retry_after.rs:20-39`                                       |
| 7   | Tidak ada deadline total request; hanya idle timeout 300 detik per event                                                              | `codex-client/src/provider.rs:84-93`, `sse/responses.rs:619-623`             |
| 8   | Compaction dipicu sebelum turn, di tengah turn (background), dan sesudah turn (foreground)                                            | `core/src/session/turn.rs:274-286`, `744-757`, `923-945`                     |
| 9   | Loop berhenti pada satu predikat: `needs_follow_up = model_needs_follow_up                                                            |                                                                              | has_pending_input` | `core/src/session/turn.rs:741` |

### 2.3 Perakitan konteks

| #   | Fakta                                                                                                                               | Bukti                                                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1   | `AGENTS.md` dicari root→cwd, `AGENTS.override.md` menang, budget default 32 KiB lalu dipotong                                       | `core/src/agents_md.rs:216-270`, `config/src/config_toml.rs:76` |
| 2   | Instruksi host di atas 10.000 token **ditolak**, bukan dipotong                                                                     | `core/src/agents_md_manager.rs:203-212`                         |
| 3   | AGENTS.md disuntik sebagai fragmen `user` berlabel `<INSTRUCTIONS>`                                                                 | `core/src/context/user_instructions.rs:19-40`                   |
| 4   | Environment context punya field tetap (cwd, shell, network, filesystem, tanggal) dan batas per field                                | `core/src/context/world_state/environment.rs:270-321`           |
| 5   | Skills: katalog adalah fragmen `developer`, body yang dipilih adalah fragmen `user`; deskripsi dibatasi 1.024 char, body 8.000 byte | `ext/skills/src/fragments.rs:42-119`, `render.rs:23-32`         |
| 6   | Setiap section world-state mendiff snapshot; section tak berubah tidak mengirim apa pun                                             | `core/src/context/world_state/agents_md.rs:45-74`               |
| 7   | Prompt per model dipilih lewat longest-prefix slug dari katalog, dengan fallback `prompt.md`                                        | `models-manager/src/manager.rs:1237-1252`                       |

### 2.4 Persistensi dan observability

| #   | Fakta                                                                                                                      | Bukti                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1   | Satu baris rollout = envelope (`timestamp`, `ordinal`) + union 13 varian                                                   | `history/src/lib.rs:424-449`, `672-679`                                |
| 2   | Penulis tunggal lewat channel 256; `Flush`/`Persist` adalah barrier, item baru dihapus dari buffer setelah sukses          | `rollout/src/recorder.rs:1025-1029`, `1901-1965`                       |
| 3   | Durabilitas line-atomic (`write_all` + `flush`), `sync_data` hanya saat realtime seal                                      | `rollout/src/recorder.rs:2096-2103`, `1782-1798`                       |
| 4   | Resume melewati baris rusak, tetapi wajib punya satu `SessionMeta` yang valid                                              | `rollout/src/recorder.rs:1131-1202`                                    |
| 5   | Checkpoint hanya dipakai bila **lengkap**; checkpoint lebih lama tidak boleh menggantikan yang lebih baru                  | `session/rollout_reconstruction.rs:66-92`                              |
| 6   | History model jauh lebih miskin dari history durable: `EventMsg`, `TurnContext`, `TokenUsageRecord` tidak pernah di-replay | `session/rollout_reconstruction.rs:650-660`                            |
| 7   | Telemetri memisahkan log sensitif (email, argumen tool) dari trace (hanya ukuran/asal)                                     | `otel/src/events/shared.rs:15-46`, `otel/src/tool_result.rs:66-75`     |
| 8   | Determinisme tes berasal dari provider palsu yang menyajikan SSE per indeks request + snapshot ternormalisasi              | `core/tests/common/responses.rs:1568-1586`, `context_snapshot.rs:1-11` |

### 2.5 Safety dan izin

| #   | Fakta                                                                                                                | Bukti                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1   | Linux memakai bubblewrap + seccomp; network restriction adalah batas syscall, bukan petunjuk environment             | `linux-sandbox/src/linux_run_main.rs:62`, `seccomp.rs:264-275`   |
| 2   | Kebijakan approval adalah fungsi dari policy × apakah filesystem benar-benar dibatasi                                | `core/src/tools/sandboxing.rs:208-243`                           |
| 3   | Execpolicy deny-dominant: `Allow < Prompt < PromptUser < Forbidden`, gabungan mengambil yang paling ketat            | `execpolicy-rules/src/decision.rs:9-18`, `policy.rs:585-588`     |
| 4   | Penolakan kembali ke model sebagai output tool (`RespondToModel`, dipotong 900 token); hanya `Abort` mengakhiri turn | `core/src/tools/approvals.rs:504-520`, `tools/events.rs:453-477` |
| 5   | Sandbox yang diminta tetapi tidak tersedia menghasilkan `SandboxUnavailable`, bukan downgrade diam-diam              | `sandboxing/src/manager.rs:539-543`                              |
| 6   | Status izin disuntik sebagai section world-state yang di-diff, bukan snapshot penuh tiap turn                        | `context/world_state/permissions.rs:138-226`                     |

---

## 3. Gap analysis terhadap agent kita

Diperiksa langsung di `assistant-agent/src` dan `lib/platform/assistant` pada
commit `00079f4`.

| #   | Area             | Codex                                                   | Kita sekarang                                                                                            | Selisih                                      |
| --- | ---------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| G1  | Read-only        | Ditegakkan kernel/sandbox                               | Tool query memakai koneksi yang sama dengan penulisan storage; tidak ada `read_only`/`statement_timeout` | Penegakan ada di prompt saja                 |
| G2  | Validasi argumen | Tiap handler mem-parse tipe sendiri; tipe salah = error | `number()`/`text()` mengembalikan `Option`, tipe salah jatuh ke default diam-diam                        | Jawaban bisa salah tanpa sinyal              |
| G3  | Retry stream     | Budget terpisah pra-stream vs pasca-handshake           | `MAX_ATTEMPTS = 3` membungkus request; kegagalan di tengah stream langsung terminal                      | Stream yang putus di awal tidak dicoba ulang |
| G4  | Paralel tool     | Opt-in, hasil berurutan                                 | `for call in &turn.tool_calls` berurutan                                                                 | Latensi = jumlah tool                        |
| G5  | Tes loop         | Provider palsu + snapshot request                       | Tes Rust hanya fungsi murni (`resolve_thinking`, `shape`)                                                | Regresi loop tak tertangkap                  |
| G6  | Prefix stabil    | Instruksi stabil terpisah dari fakta volatil            | `Current UTC time` ada di system prompt sehingga prefix berubah tiap run                                 | Cache prefix tidak pernah kena               |
| G7  | Truncation       | Header menyebut token asli + baris                      | Sudah setara (P4)                                                                                        | —                                            |
| G8  | Budget hasil     | Per model/policy                                        | Sudah per kelas tool (P5)                                                                                | —                                            |
| G9  | Compaction       | Pra/tengah/pasca turn                                   | Pra-turn berringkasan; tengah turn belum                                                                 | Risiko kehabisan window saat tool besar      |
| G10 | Error taxonomy   | `Never/ServerDirected/Backoff/Fallback`                 | `retryable_status` + `quota_exhausted`                                                                   | Cukup untuk satu provider                    |

Catatan: G6 hanya berbiaya kecil (system prompt ~2 KB) tetapi murah diperbaiki
dan membuat prefix sepenuhnya deterministik.

---

## 4. Usulan prioritas

Urutan dipilih supaya tiap langkah aman dan bisa diverifikasi sendiri.

### P6 — Koneksi read-only untuk tool (nilai tertinggi)

Tool lokal memakai koneksi PostgreSQL terpisah dengan
`default_transaction_read_only = on`, `statement_timeout`, dan
`idle_in_transaction_session_timeout`. Koneksi tulis tetap dipakai storage dan
`/internal`. Dengan begitu, bug di tool tidak bisa menulis apa pun, dan satu
query lambat tidak bisa menggantung seluruh run.

- Ukuran: S–M (`db.rs` + satu call site di `run.rs`).
- Risiko: `infrastructure_health`/`status_page` membaca view statistik; perlu
  dipastikan semua SELECT (sudah).
- Verifikasi: tool tetap menghasilkan data; `INSERT` dari koneksi read-only
  gagal; query `pg_sleep(30)` kena timeout.

### P7 — Argumen tool yang ketat

Helper `number`/`text`/`flag` membedakan "tidak dikirim" dari "dikirim dengan
tipe salah". Tipe salah menghasilkan `ok=false` dengan pesan yang menyebut nama
argumen dan tipe yang diharapkan, bukan default. Kunci tak dikenal ditolak.

- Ukuran: M (12 tool, tetapi polanya satu).
- Nilai: menghilangkan kelas jawaban salah yang tidak pernah terlihat.
- Verifikasi: tes Rust per helper + satu tes yang mengirim `{"limit":"10"}`.

### P8 — Harness provider palsu untuk loop

Server axum kecil di dalam tes yang menyajikan NDJSON berskrip per indeks
request. Tes end-to-end pertama: jawaban teks langsung, tool tak dikenal,
argumen rusak, dan `finish_reason=length`. Tidak perlu dependensi baru (`axum`
dan `tokio-stream` sudah ada).

- Ukuran: M.
- Nilai: mengunci perilaku loop sebelum P9/P10 mengubahnya.

### P9 — Retry yang sadar posisi stream

Pisahkan kegagalan sebelum byte pertama (boleh diulang dengan budget penuh) dari
kegagalan setelah delta terkirim (terminal, karena mengulang akan menduplikasi
teks di UI). Ganti `retryable_status` dengan enum keputusan.

- Ukuran: M.
- Risiko: salah klasifikasi bisa menggandakan output; ditutup oleh P8.

### P10 — Tool paralel dengan urutan tetap

Jalankan tool read-only secara konkuren dengan `join_all`, hasil disisipkan
sesuai urutan call. UI tetap menerima `ToolResult` per id.

- Ukuran: S–M.
- Nilai: hanya terasa saat model meminta beberapa tool sekaligus; karena itu
  dikerjakan setelah keamanan dan tes.

### P11 — Prefix prompt yang stabil

Pindahkan `Current UTC time` dari system prompt ke fragmen volatil terpisah per
turn, sehingga prefix stabil byte-per-byte dan cache provider punya peluang.

- Ukuran: S.

---

## 5. Yang tetap tidak diadopsi

- **Dual transport WS+HTTP, `previous_response_id`, warmup `generate:false`.**
  Kompleksitas itu dibayar untuk ekonomi cache ChatGPT, bukan untuk satu agent.
- **Union 13 varian dan replay 755 baris.** Kita tidak punya kebutuhan resume
  lintas proses; schema pesan + usage terpisah sudah cukup.
- **`Fatal` yang bisa dipicu output model.** Panggilan tool cacat harus selalu
  recoverable.
- **Sanitasi JSON Schema diam-diam dan panic saat registrasi duplikat.**
- **Sandbox OS, approval flow, exec policy.** Tidak ada proses lokal tak
  tepercaya; padanan yang benar adalah role/transaksi database (P6).

---

## 6. Catatan verifikasi

Klaim di atas berasal dari pembacaan kode oleh lima analisis terpisah. Enam
klaim yang paling menentukan sudah dicek ulang langsung pada commit yang sama:
dua cabang `FunctionCallError`, default `supports_parallel_tool_calls() == false`,
`DEFAULT_PROJECT_DOC_MAX_BYTES = 32 KiB`, `RetryAfter` sebagai deadline absolut,
header truncation yang menyebut token asli dan total baris, serta `AGENTS.md`
sebagai fragmen `user`.

Sisi kita diperiksa di `assistant-agent/src/run.rs` (loop tool berurutan,
`MAX_ATTEMPTS`, penanganan argumen non-JSON), `assistant-agent/src/openai.rs`
(body request, retry, `read_stream`), `assistant-agent/src/db.rs` (satu koneksi
lazy tanpa SET read-only), dan `assistant-agent/src/local_tools.rs` (helper
`number`/`text`/`flag` yang melakukan coercion).
