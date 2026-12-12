---
status: supersedes ADR-0008
---

# The Control Plane is rewritten in Laravel for Rust

After the production cutover, the only Control Plane served is the crate at the repo root (Laravel for Rust 0.1.4 + Inertia v3 + React), and the only Node Agent is `agent-rs/`. The old Next.js/Go tree — `app/`, `lib/`, `worker/`, `agent/`, `assistant-agent/`, `features/`, `components/`, `database/`, `scripts/`, `tests/`, `test/` — is removed from `main`.

The reason is not just language: two implementations that both stay alive make every fix be done twice, and the router, worker, and domain types in the old tree no longer take traffic. Keeping both on `main` also forces CI to run two full toolchains for changes that touch only one side.

Accepted consequences:

- The full history stays available on the `archive/legacy-nextjs-tree` branch, not on `main`. Bringing the old tree back means re-checking every database migration that ran after the cutover.
- **ADR-0008 no longer applies**: `features/admin/**` was removed too, and the Platform Admin UI now lives as React components in `resources/js/pages/Admin/**`. The parity kept now is behavior and visual vocabulary, not byte-identity with stealth-forge.
- The PostgreSQL schema is preserved as is. The Rust models map the existing camelCase tables; new migrations are additive only.
- `contracts/agent.openapi.yaml` stays the only HTTP contract between the Control Plane and the Node Agent. The Go generator artifacts (`internal/api/generated.gen.go`, `contracts/generated/`) are removed because there are no Go consumers left.
- CI has only two Rust jobs: `control-plane` (including the frontend) and `agent-rs`.
