# Studi openai/codex — cara membangun agent yang benar

Sumber: `https://github.com/openai/codex`, clone shallow di `/tmp/opencode/codex`,
commit `33aab1f` (2026-12-01). Metode: 5 subagent membaca area berbeda, lalu
setiap klaim diverifikasi ulang ke file aslinya.

Dokumen ini mencatat **apa yang benar-benar dijalankan kode**, bukan apa yang
ditulis dokumentasi repo. Di beberapa tempat keduanya berbeda.

---

## Ringkasan: 10 prinsip yang layak ditiru

1. Prompt sistem adalah **data per model**, bukan `if` di kode.
2. Prompt dikirim **sekali** sebagai pesan `developer` pertama; request
   berikutnya membawa prefix yang sudah tercatat.
3. Setiap konteks yang disuntik harness diberi **penanda tertutup** dan
   **provenance**, dan tidak pernah dihitung sebagai otorisasi user.
4. Konteks bersifat **diffable**: bagian yang tidak berubah tidak dikirim ulang.
5. **Satu turn aktif** per session; turn baru menggantikan yang lama dengan
   alasan eksplisit, bukan diam-diam.
6. Loop **tidak dibatasi jumlah langkah**; yang membatasi adalah budget token
   dan kondisi semantik (tool call tertunda, `end_turn`, input baru).
7. Error **tool** dikembalikan ke model; error **provider/transport** diberikan
   ke user. Dua jalur berbeda, tidak dicampur.
8. Pembatalan adalah **protokol dua fase**: cancel token → grace singkat →
   abort paksa, dengan penanda "turn diinterupsi" agar turn berikutnya tahu.
9. Tool output dan konteks punya **batas keras** dengan pemotongan deterministik
   yang memberi tahu model apa yang hilang.
10. Delegasi ke subagent adalah **thread baru** dengan path hierarkis, edge
    parent dipersist sebelum child dibuat, dan laporan child dipotong.

---

## 1. Prompt

### Fakta penting: prompt hidup ada di katalog, bukan di file `.md` yang terlihat

- `codex-rs/protocol/src/models.rs:1813` memuat
  `BASE_INSTRUCTIONS_DEFAULT = include_str!("prompts/base_instructions/default.md")`,
  tetapi itu hanya nilai default `BaseInstructions`.
- Session normal mengambil template dari `ModelInfo -> ModelMessages.instructions_template`
  (`codex-rs/models-manager/src/model_info.rs:150-157`), yang bersumber dari
  `codex-rs/models-manager/models.json`. Fallback terakhir adalah
  `codex-rs/models-manager/prompt.md` (`model_info.rs:17`).
- File `codex-rs/core/gpt_5_codex_prompt.md`, `gpt-5.2-codex_prompt.md`,
  `gpt-5.1-codex-max_prompt.md`, `gpt_5_2_prompt.md`, `gpt_5_1_prompt.md`
  **tidak direferensikan kode mana pun** di commit ini (grep kosong). Jangan
  menyimpulkan perilaku runtime dari file-file itu.
- Pemilihan prompt berbasis slug dengan longest-prefix match lalu retry
  namespaced satu segmen (`models-manager/src/manager.rs:1237-1281`).

### Urutan perakitan (turn normal)

1. `developer`: base instructions, disisipkan di `input[0]`
   (`core/src/client.rs:1296-1308`).
2. `developer`: bundel instruksi — custom developer instructions, instruksi
   pindah model, katalog skills, permissions, mode kolaborasi, apps/plugins,
   ringkasan namespace tool, section extension, mode multi-agent, katalog model
   (`core/src/session/world_state.rs:213-560`).
3. `developer`: item mandiri + satu pesan mode multi-agent bila ada
   (`core/src/session/mod.rs:5669-5677`).
4. `user`: satu pesan berisi `# AGENTS.md instructions`, lalu
   `<environment_context>`, lalu fragmen user lain
   (`core/src/session/mod.rs:5678-5684`,
   `core/src/context/user_instructions.rs:24-31`).
5. `user`: prompt asli dari pengguna.
6. Tool spec (top-level, atau prefix `AdditionalTools` + ringkasan namespace).

Fragmen berurutan dengan role sama digabung menjadi satu pesan
(`context_manager/updates.rs:20-47`), sehingga struktur pesan stabil dan
prefix-friendly untuk cache.

### Aturan yang dipakai

- **Role = otoritas.** Base/developer/permissions = `developer`; AGENTS.md dan
  environment = `user`; body `SKILL.md` = `user`; katalog skill = `developer`.
  Ini berbeda dari komentar di prompt lama yang bilang AGENTS ikut pesan
  developer.
- **Penanda, bukan prosa.** `<environment_context>`,
  `# AGENTS.md instructions` … `</INSTRUCTIONS>`, `<skills_instructions>`,
  `<skill>`. Semua tertutup.
- **Provenance terstruktur.** `content_item_kinds` menandai asal fragmen
  (`agents_md.instructions`, `skills`, `developer_instructions`), dan harness
  memakai metadata itu untuk membedakan otorisasi user dari konteks
  (`context/contextual_user_message.rs:54-84`).
- **Diff, bukan ulang.** Section yang tidak berubah tidak menghasilkan update;
  perubahan memakai kalimat eksplisit "These AGENTS.md instructions replace all
  previously provided…" (`context/world_state/agents_md.rs:51-58`).
- **Setiap permukaan punya batas.** Project docs dibatasi `project_doc_max_bytes`,
  thread instructions 10k token (ditolak, bukan dipotong), body skill 8.000 byte,
  ringkasan namespace tool 4 KiB, roster subagent 8 agent / 1 KiB.
- **Truncation deterministik dan dilaporkan.** AGENTS dipotong per byte lalu
  `from_utf8_lossy` (`core/src/agents_md.rs:151-177`).

### Yang layak ditiru

- Jadikan prompt sebagai data yang bisa dipilih per model; jangan sebar cabang
  `if model == …` di kode.
- Kirim base prompt sekali, lalu andalkan prefix yang tercatat.
- Beri setiap suntikan konteks penanda + provenance + batas ukuran.
- Pisahkan bagian stabil dari bagian volatil, dan diff-kan.
- Gunakan progressive disclosure: tampilkan nama+deskripsi skill, muat isinya
  hanya saat dipilih.

---

## 2. Harness

### Anatomi

- Satu `ActiveTurn` per session. `spawn_task` lebih dulu membatalkan task lama
  dengan `TurnAbortReason::Replaced` (`core/src/tasks/mod.rs:301-310`), lalu
  `start_task` menolak bila slot masih dimiliki turn lain (`:357-360`).
- `TurnContext` = konfigurasi per turn; `StepContext` = snapshot beku per
  request sampling (tools, MCP, model, environment). Pemisahan ini yang membuat
  tool list dan akuntansi token reproducible.
- `RegularTask::run_turns` memanggil `run_turn` selama ada input dan tidak ada
  kondisi terminal (`core/src/tasks/regular.rs:154-179`).
- Loop step (`core/src/session/turn.rs:557`) melakukan: drain input steer →
  hook → reminder budget/waktu → ambil `StepContext` → bangun prompt dari
  history → sampling.
- `run_sampling_request` memiliki retry loop (`turn.rs:2123`), dan
  `handle_output_item_done` langsung memulai future tool saat item selesai
  (`core/src/stream_events_utils.rs:352-420`).

### Kontrol loop

- **Tidak ada `max_steps`/`max_turns`.** Pencarian konstanta kosong; komentar di
  `turn.rs:812` menyatakan loop boleh tak terbatas selama compaction bekerja.
- Kondisi lanjut: ada tool call (`needs_follow_up`), `end_turn == Some(false)`,
  atau input user baru. Balasan selesai tanpa tool call dan tanpa input
  mengakhiri turn (`turn.rs:862-975`).
- Budget dijaga gate monotonik `RolloutWorkGate::check_start`
  (`core/src/rollout_budget/work_gate.rs:24-33`); API per-step ada tetapi masih
  stub di commit ini.
- Batas context: full-window cap dan ambang auto-compact terpisah
  (`core/src/session/context_window.rs:86-120`).
- Tool paralel: izin per tool (`tools/router.rs:275-279`), tool non-paralel
  mengambil write lock (`tools/parallel.rs:344-356`), eksekusi di-`spawn`
  (`:323`), hasil dikumpulkan sesuai urutan model lewat `FuturesOrdered`
  (`turn.rs:3580-3582`). Artinya eksekusi tumpang tindih dengan streaming,
  tetapi transkrip tetap deterministik.

### Error, retry, interrupt

- Retry provider mengikuti `Retry-After` atau backoff eksponensial
  (`core/src/responses_retry.rs:72`, `protocol/src/error.rs:481-490`).
- Error terminal tidak pernah di-retry: `ContextWindowExceeded`, `TurnAborted`,
  `UsageLimitReached`, kegagalan billing, dan hook-denied masuk policy `Never`
  (`protocol/src/error.rs:492-541`).
- `FunctionCallError` hanya punya dua arm: `RespondToModel` dan `Fatal`
  (`tools/src/function_call_error.rs:5-10`). Yang pertama menjadi tool output
  `success: false`; yang kedua menghentikan turn.
- Interrupt: cancel token → tunggu `GRACEFULL_INTERRUPTION_TIMEOUT_MS = 100`
  (`core/src/tasks/mod.rs:87`) → `abort()`. Tool yang tidak selesai diganti
  output sintetis `"aborted by user after {secs}s"` (`tools/parallel.rs:530-540`).
- Turn yang diinterupsi mencatat penanda yang terlihat model, agar turn
  berikutnya tidak berhalusinasi kontinuitas (`tasks/mod.rs:123-143`).

### Persistensi dan telemetri

- `send_event` menulis ke rollout (`session/mod.rs:2822`); event terminal
  didahului `flush_rollout` (`tasks/mod.rs:492-510`).
- Token dihitung per delta turn, dipancarkan sebagai `TurnTokenUsageFact`
  (`tasks/mod.rs:1029-1036`), plus span attributes dan timer E2E.

### Yang layak ditiru

- Pisahkan konteks turn (mutable) dari konteks step (beku).
- Jangan campur error tool dan error provider.
- Klasifikasikan terminal vs transien secara eksplisit sebelum retry.
- Pipeline tool calls, tetapi susun hasil sesuai urutan model.
- Interrupt dua fase dengan grace pendek dan penanda yang terlihat model.
- Flush state sebelum mengumumkan event terminal.
- Reserve context dengan hard cap terpisah dari ambang compaction.

---

## 3. Multi-agent

### Model

- **Agent = thread.** Tidak ada objek agent terpisah; identitasnya `ThreadId` +
  `AgentMetadata { agent_id, agent_path, agent_nickname, agent_role }`
  (`core/src/agent/types.rs:15-20`).
- `AgentPath` hierarkis (`/root`, `/root/task1/task1_1`); referensi relatif
  diselesaikan di subtree pemanggil, path absolut dimulai `/`
  (`protocol/src/agent_path.rs:17-72`).
- Link parent dibawa di metadata session:
  `SessionSource::SubAgent(ThreadSpawn { parent_thread_id, depth, agent_path, … })`
  (`protocol/src/protocol.rs:3339-3351`).
- Satu pohon = satu `LocalAgentRuntime` (registry, mailbox, execution limiter,
  budget) (`core/src/agent/control/runtime.rs:236-244`).
- Edge spawn dipersist **sebelum** child dibuat, sehingga crash tidak
  meninggalkan topologi yatim (`core/src/agent/control/spawn.rs:923-936`).

### Delegasi

1. Spawn dengan `message`/`items`, model/effort opsional, `fork_turns`.
2. Child mewarisi config parent, lalu role layer menimpa sebagian
   (`agent/child_config.rs:57-128`).
3. Slot identitas diambil atomik dari registry dengan RAII
   (`registry.rs:102-122`, `:399-408`).
4. Prompt awal dikirim sebagai `InterAgentCommunication` tipe `NEW_TASK`
   dengan `trigger_turn=true` (`control/api.rs:75-107`).
5. Child adalah thread penuh; boleh spawn anak lagi.
6. Saat turn terminal, hasil dikirim sebagai `FINAL_ANSWER`
   (`control/completion.rs:28-152`), dipotong ~1.000 token
   (`core/src/session_prefix.rs:8-46`).
7. Hasil **diantrikan**, tidak membangunkan parent otomatis
   (`trigger_turn=false`), sehingga tidak ada ping-pong storm.

### Batas

- Slot V2 default 4 per session termasuk root → 3 child
  (`core/src/config/mod.rs:286`). V1 default 6.
- `wait_agent`: min 10 s, default 30 s, maks 1 jam (`config/mod.rs:287-289`).
- Depth hanya ditegakkan di V1 (`agent_max_depth`, default 1); V2 tidak
  mengecek depth sama sekali.
- Permission child hanya boleh menyempit, tidak boleh menambah otoritas
  (`agent/role.rs:1-4`, `control/spawn.rs:479-524`).

### Isolasi

- **Tidak ada isolasi filesystem.** Semua agent berbagi direktori dan container;
  prompt secara eksplisit mengatakan itu
  (`prompts/src/multi_agent_instructions.rs:15-19`).
- Konflik dihindari lewat instruksi: "disjoint write set"
  (`tools/handlers/multi_agents_spec.rs:767`) dan peran `worker`.
- Yang terisolasi: history, konfigurasi, akuntansi eksekusi, mailbox, dan
  visibilitas tool.

### Temuan penting: dokumentasi mati

`codex-rs/core/templates/agents/orchestrator.md` dan
`codex-rs/core/templates/collab/experimental_prompt.md` **tidak direferensikan
kode mana pun**. Teks orkestrasi yang hidup berasal dari tiga sumber lain:
role text (`prompts/src/model_messages/multi_agent.rs:9-47`), mode gate
(`core/src/session/multi_agents.rs:103-113`), dan hint runtime
(`prompts/src/multi_agent_instructions.rs:10-19`).

### Mode gate

- Default `ExplicitRequestOnly`: jangan spawn subagent kecuali user/AGENTS/skill
  memintanya.
- `Ultra`: delegasi proaktif dianjurkan bila pekerjaan bisa diparalelkan.

### Yang layak ditiru

- Agent = thread + path hierarkis; replay/resume jadi gratis.
- Persist edge sebelum spawn.
- Gate delegasi lewat teks mode yang bisa diubah runtime, bukan hard-code di
  deskripsi tool.
- Tetap kerjakan critical path secara lokal; delegasikan sidecar.
- Beri tahu model jumlah slot konkuren.
- Kembalikan hasil sebagai pesan antrian, bukan turn otomatis.
- Potong laporan child agar tidak membanjiri context parent.
- Buat `close_agent` rekursif, `interrupt` dangkal.

### Yang jangan ditiru

- Tiga permukaan prompt hidup + dua file mati yang saling tumpang tindih.
- Dua jalur completion (watcher + hook) dengan cabang mati.
- Depth control yang hanya ada di V1.
- Isolasi file berbasis prosa pada filesystem bersama; kalau butuh jaminan,
  pakai isolasi nyata.
- Stack identity remote (Ed25519/JWT) + message board sebelum ada agent lintas
  mesin.

---

## 4. Tools & sandbox

Catatan: `docs/sandbox.md` dan `docs/execpolicy.md` masing-masing hanya 3 baris
dan menunjuk ke dokumentasi eksternal, jadi seluruh bagian ini berasal dari kode.

### Kontrak tool

Tool dirakit per turn oleh `spec_plan.rs:121`, digerbangi oleh feature flag,
kemampuan model (`shell_type`, `apply_patch_tool_type`), dan config runtime.

| Tool                  | Fungsi                                                     | Gerbang                                   |
| --------------------- | ---------------------------------------------------------- | ----------------------------------------- |
| `exec_command`        | Jalankan shell di PTY, kembalikan output atau session id   | `Feature::ShellTool` + model `shell_type` |
| `write_stdin`         | Kirim/poll sesi exec hidup                                 | hanya unified exec                        |
| `apply_patch`         | Add/update/delete/move file lewat grammar Lark             | `apply_patch_tool_type`                   |
| `update_plan`         | Ganti rencana tugas                                        | `update_plan_enabled`                     |
| `request_user_input`  | Pertanyaan pilihan ganda terstruktur                       | eksperimental                             |
| `request_permissions` | Minta pelebaran sandbox untuk satu call                    | `Feature::RequestPermissionsTool`         |
| `view_image`          | Lampirkan gambar lokal                                     | `Feature::ViewImage`                      |
| `web_search`          | Pencarian hosted                                           | `web_search_mode != Disabled`             |
| `tool_search`         | Temukan tool deferred                                      | `supports_search_tool`                    |
| MCP resources         | list/read resource & template                              | ada server MCP                            |
| MCP tools             | Tiap tool server jadi fungsi bernamespace                  | config server                             |
| Multi-agent           | `spawn_agent`, `send_message`, `wait_agent`, `list_agents` | `collab_tools_enabled`                    |
| Code Mode             | `exec`/`wait` membungkus JS                                | `ToolMode::CodeMode`                      |

### Eksekusi dan pembentukan output

- Timeout default `exec_command` = **10 detik**
  (`core/src/exec.rs:67`), yield di-clamp 250 ms–30 s, maksimum 64 proses
  unified-exec.
- Output dibatasi **dua kali**: buffer capture head/tail simetris 1 MiB yang
  membuang bagian tengah dan mencatat `omitted_bytes`
  (`utils/head-tail-buffer/src/lib.rs:11-34`), lalu render menambahkan penanda
  dan `Warning: truncated output (original token count: N)`
  (`unified_exec/output.rs:37-70`).
- Budget token default untuk output = **10.000**.
- Respons ke model memakai header deterministik: exit code, wall time, jumlah
  baris, lalu `Output:` (`core/src/tools/context.rs:587-637`).
- Riwayat durable lebih ketat: **64 KiB** untuk output command dan hasil MCP,
  dengan penanda persistensi (`rollout/src/policy.rs:17-20`).
- Timeout dan kegagalan diberikan sebagai teks yang bisa dibaca model, bukan
  sekadar error (`core/src/tools/mod.rs:133-142`).

### Matriks sandbox

| Platform | Mekanisme                                                                                                                                                          | Bukti                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| macOS    | Seatbelt, mulai dari `(deny default)`; hanya exec/fork/signal same-sandbox dan tulis ke root yang diizinkan                                                        | `sandboxing/src/seatbelt_base_policy.sbpl:8-19`  |
| Linux    | `bwrap` + `--new-session --die-with-parent`, root bind, `/dev` privat, namespace user/IPC baru, `--unshare-net` saat network mati, seccomp + `PR_SET_NO_NEW_PRIVS` | `linux-sandbox/src/bwrap.rs:265-300`, `:340-370` |
| Windows  | restricted token atau MXC                                                                                                                                          | `protocol/src/sandbox.rs:29-35`                  |
| None     | hanya bila policy menyatakan sandbox tidak perlu; eskalasi butuh approval                                                                                          | `sandboxing/src/manager.rs:422-431`              |

Dua lapis policy: `SandboxPolicy` lama (`read-only`, `workspace-write`,
`danger-full-access`) dan `PermissionProfile` baru (`Managed`, `Disabled`,
`External`) yang menurun menjadi `FileSystemSandboxPolicy`
(`protocol/src/permissions.rs:610-652`).

Detail penting: di dalam writable root, path `.git`, `.agents`, `.codex`, dan
`.aws` tetap **read-only** karena bisa dipakai menaikkan privilege
(`protocol/src/permissions.rs:891-894`). Linux juga menutup ancestor yang tidak
terbaca sebelum mem-bind mount writable (`bwrap.rs:600-640`).

### Approval dan exec policy

- Mode: `UnlessTrusted`, `OnRequest` (default), `Granular`, `Never`
  (`protocol/src/protocol.rs:1181-1204`).
- Keputusan per call: `Never` lewati; `OnRequest`/`Granular` minta approval
  selama filesystem policy masih `Restricted`; `UnlessTrusted` selalu minta.
  `Granular` bisa menaikkan itu menjadi `Forbidden`
  (`core/src/tools/sandboxing.rs:208-244`).
- Aturan command dievaluasi lebih dulu lewat Starlark `prefix_rule(pattern=…,
decision=…)`, `network_rule`, dan `host_executable`
  (`execpolicy/src/parser.rs:334-430`).
- Command berbahaya atau yang tidak bisa diklasifikasi **fail closed**: prompt
  bila approval diizinkan, forbid di mode `Never`. Deteksi menembus wrapper
  (`env`, `trap`, dll.) dan berhenti di kedalaman 8
  (`shell-command/src/command_safety/is_dangerous_command.rs:35-50`).
- Hook berjalan sebelum reviewer; denial dari hook selalu menang, dan
  checkpoint managed tetap butuh manusia walau hook mengizinkan
  (`core/src/tools/approvals.rs:604-660`).

### MCP

- Nama tool disanitasi, diberi namespace, di-hash, dan dideduplikasi sampai
  ≤128 byte; nama asli disimpan untuk panggilan protokol
  (`codex-mcp/src/tools.rs:129-135`).
- Event dan hasil dibatasi 1 MiB; hasil durable 64 KiB; frame stdio 8 MiB;
  katalog 100 halaman / 2.048 item / cursor 64 KiB.
- Approval diturunkan dari anotasi tool (destruktif/open-world) dan mode per
  server (`core/src/mcp_tool_call.rs:2084-2128`).
- Kredensial diberikan lewat referensi environment variable, dengan peringatan
  eksplisit bahwa command line bisa diperiksa
  (`config/src/mcp_types.rs:705-718`).

### Pelajaran keamanan yang layak ditiru

1. Gerbang kapabilitas secara struktural (feature/model/policy), bukan lewat
   teks prompt.
2. Deny by default, lalu izinkan secara sempit.
3. Sandbox adalah batas keamanan; approval adalah UX.
4. Fail closed saat klasifikasi gagal.
5. Eksekusi tanpa sandbox harus berupa eskalasi eksplisit yang disetujui.
6. Lindungi metadata toolchain (`.git`, `.codex`, `.agents`, `.aws`).
7. Batasi output di setiap lapis dan sebutkan apa yang dibuang.
8. Namespace + hash nama tool dari server yang tidak dipercaya.
9. Jangan biarkan otomasi menggantikan checkpoint manusia.
10. Perlakukan server MCP sebagai input tidak tepercaya.

Catatan jujur: sanitasi environment default di Codex justru
`ignore_default_excludes: true` (`config/src/config_types.rs:273-283`), jadi
proteksi `*KEY*`/`*TOKEN*` itu **opt-in**, bukan default. Jangan menyalin klaim
"environment selalu disaring" tanpa membaca konfigurasinya.

---

## 5. Context, budget, compaction

### Siklus context

- Riwayat model adalah satu `Vec<ResponseItemEnvelope>` terurut di
  `ContextManager` (`core/src/context_manager/history.rs:125-170`).
- Compaction bisa terjadi di empat batas: **PreTurn** sebelum pesan user dicatat
  (`core/src/session/turn.rs:274-286`), **MidTurn** setelah satu ronde tool
  (`turn.rs:796-860`), **PostTurn** setelah jawaban (`turn.rs:920-970`), dan
  **StandaloneTurn** saat user memintanya.
- Alasan: `UserRequested`, `ContextLimit`, `ModelDownshift`, `CompHashChanged`
  (`analytics/src/facts.rs:462-468`).
- Compaction adalah **checkpoint**, bukan penghapusan: ia memasang
  `replacement_history` + `CompactedItem` (pesan, history, nomor window, snapshot
  token, metadata resume) (`core/src/session/mod.rs:5296-5330`).
- Ada tiga implementasi: ringkasan lokal, compaction remote V2 di server, dan
  reset window berbasis token budget tanpa ringkasan
  (`core/src/compact_token_budget.rs:22-38`).

### Matematika budget

- Window efektif = `context_window * effective_context_window_percent / 100`,
  default **95%** (`protocol/src/openai_models.rs:407-409`, `:571`).
- Auto-compact menyala pada `min(config_limit, 0.9 * context_window)`
  (`openai_models.rs:575-586`).
- Dua scope: `Total` (seluruh context aktif) dan `BodyAfterPrefix` (hanya
  pertumbuhan setelah prefix yang dibawa) (`protocol/src/config_types.rs:61-67`).
- Akuntansi hibrida: `total_tokens` terakhir dari server + estimasi token sejak
  laporan itu (`context_manager/history.rs:1286-1310`). Estimasi memakai
  4 byte/token.
- Ambang post-turn memakai persentase terpisah; background compaction default
  65%.

### Policy compaction

- Prompt ringkasan adalah handoff: "You are performing a CONTEXT CHECKPOINT
  COMPACTION… buat ringkasan untuk LLM berikutnya"
  (`prompts/templates/compact/prompt.md`).
- History pengganti mempertahankan item pinned + pesan user terbaru sampai
  `COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000` (`core/src/compact.rs:69`), lalu
  menambahkan ringkasan di akhir dan menyisipkan konteks awal kanonik sebelum
  pesan user terakhir.
- Remote V2: client mengirim `ResponseItem::CompactionTrigger {}` dan server
  meringkas; history dibangun ulang dari item pinned + pesan user/agent
  terbaru dengan `RETAINED_MESSAGE_TOKEN_BUDGET = 64_000`
  (`core/src/compact_remote_v2.rs:98`).
- Compaction async spekulatif berjalan sebelum ambang, sehingga foreground
  biasanya tidak membayar latensi ringkasan.
- Kegagalan: `ContextWindowExceeded` saat compaction lokal → buang item tertua
  dan coba lagi; kegagalan post-turn tidak boleh membuang jawaban yang sudah
  selesai.

### Truncation (angka yang sudah dikoreksi)

| Cap                              | Nilai                                       | Sumber                                                                           |
| -------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| Tool result default untuk model  | **10.000 byte**, ×1.2 allowance serialisasi | `protocol/src/openai_models.rs:1239`, `utils/output-truncation/src/lib.rs:48-52` |
| Unified-exec live output         | 10.000 token / 1 MiB, 64 proses             | `core/src/unified_exec/mod.rs:75-78`                                             |
| Hasil command/MCP yang dipersist | 64 KiB                                      | `rollout/src/policy.rs:17-18`                                                    |
| Pesan penolakan tool             | 900 token                                   | `core/src/tools/events.rs:37`                                                    |
| Laporan antar-agent              | 1.000 token (error 900)                     | `core/src/session_prefix.rs:9-11`                                                |
| Retensi pesan user saat compact  | 20.000 token                                | `core/src/compact.rs:69`                                                         |
| Retensi remote compaction        | 64.000 token                                | `core/src/compact_remote_v2.rs:98`                                               |

Catatan: tabel ini mengoreksi laporan awal yang menyebut "10.000 token" untuk
tool result default. Kodenya `TruncationPolicyConfig::bytes(10_000)` — byte,
bukan token. Angka 10.000 token hanya untuk output unified-exec.

Pemotongan yang masih meluap menulis ulang output tool **terbaru** lebih dulu
sampai estimasi muat, melewati item pinned, dan menggantinya dengan
`"Output exceeded the available model context and was truncated"`
(`core/src/compact_remote_history.rs:112-206`).

### Resume dan memory

- Session dipersist sebagai JSONL bertipe (`RolloutItem`): meta session, item
  response, `Compacted`, turn context, token usage, world state
  (`history/src/lib.rs:424-449`).
- Resume memilih **checkpoint terbaru yang lengkap** dan memutar ulang suffix
  setelahnya; tidak pernah menyambung checkpoint lama
  (`core/src/session/rollout_reconstruction.rs:62-100`).
- Memory adalah pipeline async terpisah dari window: ekstraksi per rollout lalu
  konsolidasi ke `~/.codex/memories/`; saat dibaca hanya ringkasan 2.500 token
  yang disuntik, dengan cap baca 20.000 token.

### Yang layak ditiru

- Budget window yang **dapat dipakai**, bukan nominal: sisakan ~5%, compact di
  90%.
- Percayai usage dari server; estimasi hanya untuk delta.
- Jadikan compaction checkpoint dengan history pengganti, bukan hapus diam-diam.
- Pertahankan pesan masuk saat compact sebelum turn.
- Compact di tengah loop, di antara tool call, bukan hanya antar-turn user.
- Jangan kehilangan jawaban yang sudah selesai karena compaction post-turn gagal.
- Jaga pasangan struktural (tool call + output) tetap utuh.
- Cap output saat ditulis, dan sebutkan ukuran asli + jumlah baris.
- Pakai budget retensi berbeda per kelas item, bukan satu cap global.
- Pisahkan history durable (fidelitas penuh) dari history yang dilihat model.

---

## 6. Gap analysis: `assistant-agent` kita

Dibandingkan dengan `assistant-agent/src/{run,context,openai}.rs` dan
`lib/platform/assistant/instructions.ts`.

| Area                   | Codex                                  | Kita                                         | Penilaian                                                        |
| ---------------------- | -------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------- |
| Prompt                 | data per model, section diffable       | satu string TS, dikirim setiap step          | Cukup. Prefix stabil → cache provider tetap bekerja              |
| Satu turn aktif        | slot + `Superseded`                    | satu run per SSE, `CancelOnDrop`             | Setara untuk use case chat                                       |
| Batas loop             | tanpa `max_steps`, gate budget         | `max_steps` 8 (clamp 1–16) + timeout         | Aman, tapi berhenti diam-diam                                    |
| Error tool vs provider | `RespondToModel` vs `Fatal`            | `ToolResult ok:false` vs `Event::Error`      | **Sudah benar**                                                  |
| Retry provider         | klasifikasi terminal vs transien       | 3x untuk 408/409/425/429/5xx                 | Sebagian: 429 kuota ikut di-retry, `Retry-After` >10 s diabaikan |
| Tool paralel           | per-capability, hasil berurutan        | sekuensial                                   | Tidak masalah: tool kita read-only dan cepat                     |
| Cancellation           | 2 fase, grace 100 ms, marker           | `select!` membuang future                    | Setara; marker tidak perlu untuk chat satu turn                  |
| Compaction             | ringkasan checkpoint + retensi 20k     | potong tool output lalu buang turn tertua    | **Celah terbesar**: bukti hilang permanen                        |
| Budget                 | usage server + delta, 95%/90%          | estimasi 3,5 char/token + kalibrasi overhead | Memadai                                                          |
| Truncation             | cap per kelas + peringatan ukuran asli | `max_tool_result_chars` + marker             | Sebagian: marker belum menyebut ukuran asli                      |
| Persistensi            | rollout JSONL, resume checkpoint       | Control Plane menyimpan pesan per turn       | Arsitektur berbeda, tidak perlu disamakan                        |
| Memory                 | pipeline async                         | tidak ada                                    | Tidak perlu                                                      |
| Sandbox                | OS-level                               | tidak ada eksekusi                           | Tidak relevan                                                    |
| Multi-agent            | pohon thread                           | tidak ada                                    | Tidak perlu untuk chat read-only                                 |

### Prioritas perbaikan

**P1 — Compaction dengan ringkasan (bukan buang).**
Saat melebihi budget, panggil model dengan prompt checkpoint untuk meringkas
turn lama, ganti dengan satu pesan ringkasan + pertahankan suffix terbaru
(termasuk pasangan tool call/output), lalu sisipkan notice seperti sekarang.
Fallback ke perilaku drop saat panggilan ringkasan gagal. Ini menutup celah
terbesar: kehilangan bukti dari percakapan panjang.

**P2 — Hentikan `max_steps` secara eksplisit.**
Saat `steps >= max_steps`, kirim pesan final yang menjelaskan bahwa batas
langkah tercapai dan sarankan pertanyaan lebih sempit, bukan hanya
`Event::Done { reason: "max_steps" }`.

**P3 — Klasifikasi 429.**
Jangan retry 429 yang body-nya menyebut kuota (`insufficient_user_quota`) atau
admission permanen; hormati `Retry-After` panjang dengan pesan "coba lagi nanti".
Ini langsung menjawab insiden 13:42 tadi.

**P4 — Marker truncation yang informatif.**
Sertakan ukuran asli dan jumlah baris pada marker, seperti Codex, agar model
tahu seberapa banyak yang hilang.

**P5 — Budget hasil per kelas tool.**
`platform_overview` dan `infrastructure_health` punya karakter berbeda; satu cap
global membuat tool yang murah ikut terpotong atau yang mahal membanjiri context.

### Yang tidak perlu ditiru

- Pohon multi-agent, memory pipeline, remote compaction, dan rollout JSONL —
  semuanya menjawab masalah Codex yang tidak dimiliki chat admin read-only.
- Tiga permukaan prompt yang tumpang tindih dan file prompt mati.
- Sandbox/approval: kita tidak mengeksekusi apa pun.

---

## 7. Status implementasi

Tiga pelajaran dengan dampak terbesar sudah diterapkan ke `assistant-agent`:

| Prioritas | Perubahan                                                                                                                                                 | Lokasi                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| P1        | Compaction berringkasan: turn lama diganti checkpoint tulisan model, bukan dibuang; trimming hanya fallback saat panggilan ringkasan gagal                | `assistant-agent/src/run.rs` (`compact_for_window`, `summarise`), `assistant-agent/src/context.rs` (`split_for_summary`, `transcript`) |
| P2        | `max_steps` tidak lagi berhenti diam-diam: run mengirim kalimat penutup yang menyebut batas langkah                                                       | `assistant-agent/src/run.rs`                                                                                                           |
| P3        | 429/403 kuota atau billing bersifat terminal (tanpa retry) dengan pesan yang menyebut penyebab; `Retry-After` di atas 10 detik dilaporkan, bukan ditunggu | `assistant-agent/src/openai.rs` (`quota_exhausted`, `retry_after_raw`)                                                                 |

Yang **tidak** diambil, dengan alasan: pohon multi-agent, pipeline memory async,
compaction remote, rollout JSONL, dan sandbox OS — semuanya menjawab masalah
Codex yang tidak dimiliki chat admin read-only ini.

---

## 8. Putaran 2

Studi lanjutan pada commit yang sama ada di [`round-2.md`](round-2.md): lima area
(permukaan tool, loop model, konteks, persistensi, safety), gap analysis terhadap
kode kita di `00079f4`, dan prioritas P6–P11. Tiga temuan utamanya: read-only
belum ditegakkan di database, argumen tool bertipe salah jatuh ke default
diam-diam, dan loop agent belum punya tes end-to-end dengan provider palsu.
