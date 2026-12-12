# The AI Agent uses the Codex CLI in an isolated worktree

The `/dashboard/ai-agent` page (Inertia in the Laravel Control Plane) runs a coding agent on top of the Codex CLI. The Control Plane stays the only authentication and Organization ownership gateway: it verifies the Member session and then calls the Rust service `agent-runtime/` over an internal HTTP call signed with HMAC. The runtime never sees browser cookies and stores no platform credentials; it only receives the already-verified `organizationId` and `userId` from the gateway.

This service lives in the same repository as the Control Plane and the Node Agent, but as its own container under the `ai-agent` Compose profile. That profile is not part of a normal `up` because the runtime refuses to boot without `AI_AGENT_RUNTIME_SECRET`, and without the secret the Control Plane does show a configuration notice.

## Worktree per session

One repository is cloned once into a bare mirror at `AGENT_RUNTIME_REPOS_DIR`, then every session gets its own `git worktree` at `AGENT_RUNTIME_WORKSPACES_DIR`. Two agents can work on the same repository without overwriting each other's files, and deleting a session only detaches the worktree without deleting the mirror. Repositories are limited to public HTTPS clone URLs in v1; private repository authentication is not supported yet.

## Codex runs through the app-server without an internal sandbox

The runtime does not call `codex exec` once per turn. It opens `codex app-server` and speaks newline-delimited JSON-RPC over stdio, the same transport as the official Codex and Orca clients. One turn is `thread/start` (or `thread/resume`) then `turn/start`; the `item/completed`, `thread/tokenUsage/updated`, and `turn/completed` notifications become runtime frames, and an interrupt uses the `turn/interrupt` RPC before falling back to a process-group signal.

Approval is disabled through `approvalPolicy: "never"` and the `danger-full-access` sandbox because the runtime container is the sandbox. The consequence is that this container must not hold the Docker socket, platform credentials, or a host mount, and may only write to the worktree and its data directory. The alternative is to enable the Codex sandbox, but that adds a dependency on `bwrap`/Landlock inside an already isolated container.

## File-based persistence

Sessions are stored as `session.json` and an append-only `events.jsonl` transcript under `AGENT_RUNTIME_DATA_DIR`, not in PostgreSQL. The runtime therefore needs no new database role or migration, and transcripts stay readable after a restart. The consequence is that quotas and cross-node auditing must be handled by the Control Plane; the runtime only manages local capacity through `AGENT_RUNTIME_MAX_SESSIONS`.

## Model providers through the Responses API

Codex 0.172 removed `wire_api = "chat"`, so the `CODEX_HOME/config.toml` the runtime writes uses `wire_api = "responses"` and `env_key = "AGENT_RUNTIME_CODEX_API_KEY"`. The provider must be OpenAI-compatible on the Responses endpoint; the key never enters the image, only the container environment.

A custom provider's model name is not in Codex's built-in catalog, so every turn uses fallback metadata and Codex emits a warning. The runtime therefore writes a `model-catalog.json` entry from the Codex prompt fetched by the Dockerfile at the same version tag, then points at it through `model_catalog_json`. Without the prompt file (e.g. when running `cargo run` locally) the runtime still works with fallback metadata; old notices already stored are also no longer sent on replay.
