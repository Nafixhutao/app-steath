# agent-runtime

The Rust service that runs Codex sessions for `/dashboard/ai-agent`. One process per node holds all sessions: a bare mirror per repository, one `git worktree` per session, and one `codex app-server` process per turn.

## Running locally

```bash
export AGENT_RUNTIME_SECRET=$(openssl rand -hex 32)
export AGENT_RUNTIME_DATA_DIR=/tmp/stealth-agent
export AGENT_RUNTIME_LISTEN=127.0.0.1:8891
export AGENT_RUNTIME_CODEX_BASE_URL=http://127.0.0.1:20128/v1
export AGENT_RUNTIME_CODEX_API_KEY=...
export AGENT_RUNTIME_CODEX_MODEL=...
cargo run
```

The Control Plane must use the same `AI_AGENT_RUNTIME_URL` and `AI_AGENT_RUNTIME_SECRET`. The page shows a setup notice when both are empty.

Custom provider models are not in Codex's built-in catalog, so Codex emits the "Defaulting to fallback metadata" warning every turn. The runtime writes `$CODEX_HOME/model-catalog.json` from the Codex prompt named by `AGENT_RUNTIME_CODEX_BASE_INSTRUCTIONS` (default `/usr/local/share/stealth/codex-base-instructions.md`, filled by the Dockerfile from the pinned Codex tag) and registers it through `model_catalog_json`. When the prompt file is missing, the runtime still works with fallback metadata.

## API

Every route except `/health` uses HMAC-SHA256 over `timestamp.method.path` (the `x-agent-timestamp` and `x-agent-signature` headers, 300-second tolerance).

| Method     | Path                                              | Notes                                             |
| ---------- | ------------------------------------------------- | ------------------------------------------------- |
| GET        | `/health`                                         | liveness, no authentication                       |
| GET        | `/v1/info`                                        | Codex version and session capacity                |
| GET        | `/v1/sessions?organizationId=`                    | the Organization's session list                   |
| POST       | `/v1/sessions`                                    | create a session; the workspace is prepared asynchronously |
| GET/DELETE | `/v1/sessions/{id}?organizationId=`               | session details / delete                          |
| POST       | `/v1/sessions/{id}/prompt`                        | start one turn                                    |
| POST       | `/v1/sessions/{id}/interrupt`                     | `turn/interrupt`, then SIGTERM/SIGKILL if needed  |
| GET        | `/v1/sessions/{id}/events?organizationId=&after=` | NDJSON with replay                                |
| GET        | `/v1/sessions/{id}/diff?organizationId=`          | worktree patch against the base SHA               |

`events` sends the frames already stored after `after`, then continues the live stream. A client reconnecting with `after=<last seq>` loses or duplicates no frame.

## Codex transport

Every turn opens `codex app-server` and speaks newline-delimited JSON-RPC over stdio, just like the official Codex and Orca clients: `initialize`, then `thread/start` (or `thread/resume` for an existing conversation), then `turn/start`. The `item/completed`, `thread/tokenUsage/updated`, and `turn/completed` notifications are translated into runtime frames. The thread id is stored in `session.json`, so the next turn resumes the same Codex rollout even if the previous app-server process has stopped. Interrupt uses the `turn/interrupt` RPC first; a process-group signal is only the fallback when the server does not answer. Approval is disabled through `approvalPolicy: "never"` and the `danger-full-access` sandbox, so the container stays the only sandbox.

## Testing

```bash
cargo test --locked --all-targets
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```
