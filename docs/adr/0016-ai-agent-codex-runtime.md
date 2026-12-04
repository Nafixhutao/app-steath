# AI Agent memakai Codex CLI di worktree terisolasi

Halaman `/dashboard/ai-agent` (Inertia di Control Plane Laravel) menjalankan agent coding di atas Codex CLI. Control Plane tetap menjadi satu-satunya gateway autentikasi dan kepemilikan Organization: ia memverifikasi sesi Member lalu memanggil service Rust `agent-runtime/` lewat HTTP internal bertanda tangan HMAC. Runtime tidak pernah melihat cookie browser dan tidak menyimpan kredensial platform; ia hanya menerima `organizationId` dan `userId` yang sudah diverifikasi gateway.

Service ini hidup di repository yang sama dengan Control Plane dan Node Agent, tetapi sebagai container sendiri di profil Compose `ai-agent`. Profil itu tidak ikut `up` biasa karena runtime menolak boot tanpa `AI_AGENT_RUNTIME_SECRET`, dan tanpa secret Control Plane memang menampilkan notice konfigurasi.

## Worktree per sesi

Satu repository di-clone sekali menjadi bare mirror di `AGENT_RUNTIME_REPOS_DIR`, lalu setiap sesi mendapat `git worktree` sendiri di `AGENT_RUNTIME_WORKSPACES_DIR`. Dua agent dapat bekerja pada repository yang sama tanpa saling menimpa file, dan penghapusan sesi cukup melepas worktree tanpa menghapus mirror. Repository dibatasi ke clone URL HTTPS publik pada v1; autentikasi repository privat belum didukung.

## Codex berjalan lewat app-server tanpa sandbox internal

Runtime tidak memanggil `codex exec` sekali per turn. Ia membuka `codex app-server` dan berbicara JSON-RPC newline-delimited di stdio, transport yang sama dengan klien resmi Codex dan Orca. Satu turn adalah `thread/start` (atau `thread/resume`) lalu `turn/start`; notification `item/completed`, `thread/tokenUsage/updated`, dan `turn/completed` menjadi frame runtime, dan interrupt memakai RPC `turn/interrupt` sebelum fallback ke process-group signal.

Approval dimatikan lewat `approvalPolicy: "never"` dan sandbox `danger-full-access` karena container runtime-lah sandboxnya. Konsekuensinya container ini tidak boleh memegang Docker socket, kredensial platform, atau mount host, dan hanya boleh menulis ke worktree serta direktori datanya. Alternatifnya adalah mengaktifkan sandbox Codex, tetapi itu menambah ketergantungan pada `bwrap`/Landlock di dalam container yang sudah terisolasi.

## Persistensi berbasis file

Sesi disimpan sebagai `session.json` dan transkrip append-only `events.jsonl` di bawah `AGENT_RUNTIME_DATA_DIR`, bukan di PostgreSQL. Runtime jadi tidak butuh role database baru atau migrasi, dan transkrip tetap terbaca setelah restart. Konsekuensinya kuota dan audit lintas node harus ditangani Control Plane; runtime hanya mengatur kapasitas lokal lewat `AGENT_RUNTIME_MAX_SESSIONS`.

## Provider model lewat Responses API

Codex 0.172 menghapus `wire_api = "chat"`, jadi `CODEX_HOME/config.toml` yang ditulis runtime memakai `wire_api = "responses"` dan `env_key = "AGENT_RUNTIME_CODEX_API_KEY"`. Provider harus OpenAI-compatible pada endpoint Responses; kunci tidak pernah masuk ke image, hanya ke environment container.

Nama model provider kustom tidak ada di katalog bawaan Codex, sehingga setiap turn memakai metadata fallback dan Codex mengeluarkan warning. Runtime karenanya menulis satu entri `model-catalog.json` dari prompt Codex yang diambil Dockerfile pada tag versi yang sama, lalu menunjuknya lewat `model_catalog_json`. Tanpa file prompt (mis. saat `cargo run` lokal) runtime tetap jalan dengan metadata fallback; notice lama yang terlanjur tersimpan juga tidak lagi dikirim saat replay.
