# openai/codex study, round 2 — gaps not yet closed

Source: `https://github.com/openai/codex`, clone at `/tmp/opencode/codex`,
commit `33aab1f` (2026-12-01). Method: five parallel reads of different areas
(tool surface, model loop, context assembly, persistence/observability,
safety/permissions), then key claims verified again directly against the source
files. Every fact below includes a `path:line` in the Codex repo.

Round one (`README.md`) produced P1–P5. This document answers the next question:
**what still separates our agent from a genuinely mature one, and which of it is
worth paying for?**

---

## 1. Summary

Five areas, one recurring pattern: **Codex trusts neither the model nor a single
layer.** Every invariant has an enforcer in a layer the model cannot talk around
— the kernel for the filesystem, the database for read-only, the type system for
retries, and the registry for tool names.

Three things stand out and we do not have them yet:

1. **Our read-only boundary is politeness, not enforcement.** Tools run on the
   same PostgreSQL connection as storage writes. There is no
   `default_transaction_read_only`, no `statement_timeout`.
2. **A tool argument of the wrong type silently becomes the default.**
   `"limit": "10"` becomes a limit of 25, not an error. The model never learns it
   was wrong.
3. **The agent loop has no behavioral test.** Our Rust tests exercise pure
   functions; there is no fake provider running `run()` end to end.

---

## 2. Verified facts per area

### 2.1 Tool surface

| #   | Fact                                                                                                                                     | Evidence                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | A tool spec is a typed object (`ToolSpec`/`ToolDefinition`) with a JSON Schema subset, not free-form JSON                                  | `codex-rs/tools/src/tool_spec.rs:19-55`, `tools/src/tool_definition.rs:6-13`              |
| 2   | Registry is `IndexMap<ToolName, RegisteredTool>`; a name rejected by policy is skipped silently, a duplicate built-in panics in debug      | `core/src/tools/registry.rs:551-581`, `624-638`                                           |
| 3   | A name is `(namespace, name)`; MCP tools are sanitized, hashed on collision, cut to 128 bytes                                              | `protocol/src/tool_name.rs:7-51`, `codex-mcp/src/tools.rs:126-275`                        |
| 4   | Parallelism is **opt-in per tool** and defaults to `false`; results are collected with `FuturesOrdered` and enter history in call order   | `tools/src/tool_executor.rs:135-137`, `core/src/session/turn.rs:3568-3582`, `4035-4039`   |
| 5   | Tool errors have only two branches: `RespondToModel` (back to the model) and `Fatal` (kills the turn)                                      | `tools/src/function_call_error.rs:3-10`, `core/src/tools/parallel.rs:184-187`             |
| 6   | There is no central schema validator; each handler parses its own arguments                                                                | `core/src/tools/router.rs:318-324`                                                        |
| 7   | Output truncation happens once at the history boundary, with a header that states the original token count and total lines                 | `core/src/context_manager/history.rs:813-829`, `utils/output-truncation/src/lib.rs:63-78` |
| 8   | Approval lives in the orchestrator, not the handler; `Forbidden` is rejected before execution                                              | `core/src/tools/orchestrator.rs:156-210`                                                  |

### 2.2 Model loop and provider

| #   | Fact                                                                                                                                   | Evidence                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | The request body is stateless and cache-oriented: `store:false`, `stream:true`, `prompt_cache_key`, deterministic item IDs              | `core/src/client.rs:1343-1406`, `thread-context-ids/src/lib.rs:45-68`        |
| 2   | `previous_response_id` exists only on the WebSocket path; HTTP always rebuilds the prompt from history                                   | `core/src/client.rs:2566-2605`, `core-api/src/common.rs:408-437`             |
| 3   | The SSE parser is permissive: broken lines are skipped, unknown events ignored, only a done/error event ends the loop                    | `codex-api/src/sse/responses.rs:614-705`                                     |
| 4   | A new tool call counts as present when the item finishes, not when an argument delta arrives                                             | `core/src/stream_events_utils.rs:361-422`                                    |
| 5   | Retry is split in two: 4 attempts before the stream, 5 attempts after the handshake; taxonomy `Never/ServerDirected/Backoff/FallBackToHttp` | `codex-api/src/endpoint/session.rs:139-152`, `protocol/src/error.rs:481-559` |
| 6   | `Retry-After` is stored as an **absolute deadline** from the moment it is received, not as a duration that can reset                     | `http-client/src/retry_after.rs:20-39`                                       |
| 7   | There is no total request deadline; only a 300-second idle timeout per event                                                            | `codex-client/src/provider.rs:84-93`, `sse/responses.rs:619-623`             |
| 8   | Compaction is triggered before a turn, mid-turn (background), and after a turn (foreground)                                             | `core/src/session/turn.rs:274-286`, `744-757`, `923-945`                     |
| 9   | The loop stops on one predicate: `needs_follow_up = model_needs_follow_up \|\| has_pending_input`                                       | `core/src/session/turn.rs:741`                                               |

### 2.3 Context assembly

| #   | Fact                                                                                                                                 | Evidence                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| 1   | `AGENTS.md` is searched root→cwd, `AGENTS.override.md` wins, default budget 32 KiB then truncated                                      | `core/src/agents_md.rs:216-270`, `config/src/config_toml.rs:76` |
| 2   | Host instructions above 10,000 tokens are **rejected**, not truncated                                                                 | `core/src/agents_md_manager.rs:203-212`                         |
| 3   | AGENTS.md is injected as a `user` fragment labeled `<INSTRUCTIONS>`                                                                  | `core/src/context/user_instructions.rs:19-40`                   |
| 4   | The environment context has fixed fields (cwd, shell, network, filesystem, date) and a per-field limit                                | `core/src/context/world_state/environment.rs:270-321`           |
| 5   | Skills: the catalog is a `developer` fragment, the selected body is a `user` fragment; description capped at 1,024 chars, body at 8,000 bytes | `ext/skills/src/fragments.rs:42-119`, `render.rs:23-32`         |
| 6   | Each world-state section diffs the snapshot; an unchanged section sends nothing                                                       | `core/src/context/world_state/agents_md.rs:45-74`               |
| 7   | The per-model prompt is selected by longest-prefix slug from the catalog, with `prompt.md` as fallback                                | `models-manager/src/manager.rs:1237-1252`                       |

### 2.4 Persistence and observability

| #   | Fact                                                                                                                            | Evidence                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1   | One rollout line = an envelope (`timestamp`, `ordinal`) + a union of 13 variants                                                 | `history/src/lib.rs:424-449`, `672-679`                                |
| 2   | A single writer through a 256 channel; `Flush`/`Persist` are barriers, new items are dropped from the buffer after success        | `rollout/src/recorder.rs:1025-1029`, `1901-1965`                       |
| 3   | Line-atomic durability (`write_all` + `flush`), `sync_data` only on a realtime seal                                              | `rollout/src/recorder.rs:2096-2103`, `1782-1798`                       |
| 4   | Resume skips broken lines, but requires one valid `SessionMeta`                                                                  | `rollout/src/recorder.rs:1131-1202`                                    |
| 5   | A checkpoint is used only when it is **complete**; an older checkpoint may not replace a newer one                               | `session/rollout_reconstruction.rs:66-92`                              |
| 6   | The model history is much poorer than the durable history: `EventMsg`, `TurnContext`, `TokenUsageRecord` are never replayed      | `session/rollout_reconstruction.rs:650-660`                            |
| 7   | Telemetry separates sensitive logs (email, tool arguments) from traces (sizes/origin only)                                       | `otel/src/events/shared.rs:15-46`, `otel/src/tool_result.rs:66-75`     |
| 8   | Test determinism comes from a fake provider that serves SSE per request index + a normalized snapshot                             | `core/tests/common/responses.rs:1568-1586`, `context_snapshot.rs:1-11` |

### 2.5 Safety and permissions

| #   | Fact                                                                                                                 | Evidence                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1   | Linux uses bubblewrap + seccomp; the network restriction is a syscall boundary, not an environment hint              | `linux-sandbox/src/linux_run_main.rs:62`, `seccomp.rs:264-275`   |
| 2   | The approval policy is a function of the policy × whether the filesystem is actually restricted                      | `core/src/tools/sandboxing.rs:208-243`                           |
| 3   | Execpolicy is deny-dominant: `Allow < Prompt < PromptUser < Forbidden`, a combination takes the strictest            | `execpolicy-rules/src/decision.rs:9-18`, `policy.rs:585-588`     |
| 4   | A denial goes back to the model as tool output (`RespondToModel`, truncated to 900 tokens); only `Abort` ends the turn | `core/src/tools/approvals.rs:504-520`, `tools/events.rs:453-477` |
| 5   | A sandbox that was requested but is unavailable produces `SandboxUnavailable`, not a silent downgrade                | `sandboxing/src/manager.rs:539-543`                              |
| 6   | Permission state is injected as a diffed world-state section, not a full snapshot every turn                         | `context/world_state/permissions.rs:138-226`                     |

---

## 3. Gap analysis against our agent

Inspected directly in `assistant-agent/src` and `lib/platform/assistant` at
commit `00079f4`.

| #   | Area             | Codex                                                     | Ours now                                                                                                     | Gap                                          |
| --- | ---------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| G1  | Read-only        | Enforced by the kernel/sandbox                            | Tool queries use the same connection as storage writes; no `read_only`/`statement_timeout`                    | Enforcement exists only in the prompt         |
| G2  | Argument validation | Each handler parses its own types; wrong type = error   | `number()`/`text()` return `Option`, a wrong type silently falls to the default                               | A wrong answer with no signal                |
| G3  | Stream retry     | Separate budget before the stream vs after the handshake   | `MAX_ATTEMPTS = 3` wraps the request; a mid-stream failure is immediately terminal                            | A stream that breaks early is never retried   |
| G4  | Parallel tools   | Opt-in, ordered results                                   | `for call in &turn.tool_calls` is sequential                                                                  | Latency = sum of the tools                    |
| G5  | Loop test        | Fake provider + request snapshot                          | Rust tests cover only pure functions (`resolve_thinking`, `shape`)                                            | Loop regressions go uncaught                  |
| G6  | Stable prefix    | Stable instructions kept apart from volatile facts        | `Current UTC time` sits in the system prompt, so the prefix changes every run                                 | The prefix cache never hits                   |
| G7  | Truncation       | Header states original tokens + lines                     | Already equivalent (P4)                                                                                       | —                                            |
| G8  | Result budget    | Per model/policy                                          | Already per tool class (P5)                                                                                   | —                                            |
| G9  | Compaction       | Before/mid/after turn                                     | Before-turn with summary; mid-turn not yet                                                                     | Risk of running out of window on a large tool |
| G10 | Error taxonomy   | `Never/ServerDirected/Backoff/Fallback`                   | `retryable_status` + `quota_exhausted`                                                                        | Enough for one provider                      |

Note: G6 costs little (the system prompt is ~2 KB) but is cheap to fix and makes
the prefix fully deterministic.

---

## 4. Proposed priorities

The order is chosen so each step is safe and can be verified on its own.

### P6 — A read-only connection for tools (highest value)

Local tools use a separate PostgreSQL connection with
`default_transaction_read_only = on`, `statement_timeout`, and
`idle_in_transaction_session_timeout`. The write connection stays in use by
storage and `/internal`. That way a bug in a tool cannot write anything, and one
slow query cannot hang the whole run.

- Size: S–M (`db.rs` + one call site in `run.rs`).
- Risk: `infrastructure_health`/`status_page` read statistics views; confirm all
  of them are SELECT (they are).
- Verification: tools still return data; an `INSERT` from the read-only connection
  fails; a `pg_sleep(30)` query times out.

### P7 — Strict tool arguments

The `number`/`text`/`flag` helpers distinguish "not sent" from "sent with the
wrong type". A wrong type produces `ok=false` with a message naming the argument
and the expected type, not a default. Unknown keys are rejected.

- Size: M (12 tools, but one pattern).
- Value: removes a class of wrong answers that is never visible.
- Verification: a Rust test per helper + one test that sends `{"limit":"10"}`.

### P8 — A fake provider harness for the loop

A small axum server inside the test that serves scripted NDJSON per request
index. The first end-to-end tests: a direct text answer, an unknown tool, broken
arguments, and `finish_reason=length`. No new dependency needed (`axum` and
`tokio-stream` are already there).

- Size: M.
- Value: locks the loop's behavior before P9/P10 change it.

### P9 — Retry aware of the stream position

Separate a failure before the first byte (may be retried with the full budget)
from a failure after a delta has been sent (terminal, because retrying would
duplicate text in the UI). Replace `retryable_status` with a decision enum.

- Size: M.
- Risk: a misclassification could double the output; P8 closes that.

### P10 — Parallel tools with a fixed order

Run read-only tools concurrently with `join_all`, insert results in call order.
The UI still receives a `ToolResult` per id.

- Size: S–M.
- Value: only felt when the model asks for several tools at once, which is why it
  comes after safety and tests.

### P11 — A stable prompt prefix

Move `Current UTC time` out of the system prompt into a separate volatile
per-turn fragment, so the prefix is byte-for-byte stable and the provider cache
has a chance.

- Size: S.

---

## 5. What is still not adopted

- **Dual transport WS+HTTP, `previous_response_id`, `generate:false` warmup.**
  That complexity is paid for ChatGPT's cache economics, not for one agent.
- **The 13-variant union and the 755-line replay.** We have no cross-process
  resume need; a message schema + separate usage is enough.
- **A `Fatal` that the model's output can trigger.** A malformed tool call must
  always be recoverable.
- **Silent JSON Schema sanitization and a panic on a duplicate registration.**
- **The OS sandbox, approval flow, exec policy.** There is no untrusted local
  process; the right analogue is a database role/transaction (P6).

---

## 6. Verification notes

The claims above come from code reading by five separate analyses. The six most
decisive claims were rechecked directly at the same commit: the two
`FunctionCallError` branches, the `supports_parallel_tool_calls() == false`
default, `DEFAULT_PROJECT_DOC_MAX_BYTES = 32 KiB`, `RetryAfter` as an absolute
deadline, the truncation header that states original tokens and total lines, and
`AGENTS.md` as a `user` fragment.

Our side was inspected in `assistant-agent/src/run.rs` (sequential tool loop,
`MAX_ATTEMPTS`, non-JSON argument handling), `assistant-agent/src/openai.rs`
(request body, retry, `read_stream`), `assistant-agent/src/db.rs` (one lazy
connection with no read-only SET), and `assistant-agent/src/local_tools.rs` (the
`number`/`text`/`flag` helpers that coerce).
