# openai/codex study — how to build an agent the right way

Source: `https://github.com/openai/codex`, shallow clone at `/tmp/opencode/codex`,
commit `33aab1f` (2026-12-01). Method: 5 subagents read different areas, then
every claim was verified again against the original files.

This document records **what the code actually runs**, not what the repo's
documentation says. In a few places the two differ.

---

## Summary: 10 principles worth copying

1. The system prompt is **per-model data**, not an `if` in code.
2. The prompt is sent **once** as the first `developer` message; later requests
   carry the prefix already recorded.
3. Every piece of context the harness injects gets a **closed marker** and
   **provenance**, and is never counted as user authorization.
4. Context is **diffable**: parts that did not change are not resent.
5. **One active turn** per session; a new turn replaces the old one with an
   explicit reason, not silently.
6. The loop is **not capped by step count**; what caps it is the token budget
   and semantic conditions (pending tool call, `end_turn`, new input).
7. **Tool** errors go back to the model; **provider/transport** errors go to the
   user. Two different paths, not mixed.
8. Cancellation is a **two-phase protocol**: cancel token → short grace →
   forced abort, with an "interrupted turn" marker so the next turn knows.
9. Tool output and context have **hard limits** with deterministic truncation
   that tells the model what is missing.
10. Delegation to a subagent is a **new thread** with a hierarchical path, the
    parent edge persisted before the child is created, and the child's report
    truncated.

---

## 1. Prompt

### Important fact: the live prompt lives in the catalog, not in the visible `.md` files

- `codex-rs/protocol/src/models.rs:1813` contains
  `BASE_INSTRUCTIONS_DEFAULT = include_str!("prompts/base_instructions/default.md")`,
  but that is only the default value of `BaseInstructions`.
- A normal session takes its template from
  `ModelInfo -> ModelMessages.instructions_template`
  (`codex-rs/models-manager/src/model_info.rs:150-157`), which is sourced from
  `codex-rs/models-manager/models.json`. The last fallback is
  `codex-rs/models-manager/prompt.md` (`model_info.rs:17`).
- The files `codex-rs/core/gpt_5_codex_prompt.md`, `gpt-5.2-codex_prompt.md`,
  `gpt-5.1-codex-max_prompt.md`, `gpt_5_2_prompt.md`, `gpt_5_1_prompt.md`
  are **not referenced by any code** at this commit (grep is empty). Do not
  infer runtime behavior from those files.
- Prompt selection is slug-based with longest-prefix match, then a one-segment
  namespaced retry (`models-manager/src/manager.rs:1237-1281`).

### Assembly order (normal turn)

1. `developer`: base instructions, inserted at `input[0]`
   (`core/src/client.rs:1296-1308`).
2. `developer`: the instruction bundle — custom developer instructions,
   model-switch instructions, skill catalog, permissions, collaboration mode,
   apps/plugins, tool namespace summary, extension section, multi-agent mode,
   model catalog (`core/src/session/world_state.rs:213-560`).
3. `developer`: standalone items + one multi-agent mode message if present
   (`core/src/session/mod.rs:5669-5677`).
4. `user`: one message containing `# AGENTS.md instructions`, then
   `<environment_context>`, then any other user fragments
   (`core/src/session/mod.rs:5678-5684`,
   `core/src/context/user_instructions.rs:24-31`).
5. `user`: the original prompt from the user.
6. Tool spec (top-level, or an `AdditionalTools` prefix + namespace summary).

Consecutive fragments with the same role are merged into one message
(`context_manager/updates.rs:20-47`), so the message structure stays stable and
prefix-friendly for caching.

### The rules in use

- **Role = authority.** Base/developer/permissions = `developer`; AGENTS.md and
  environment = `user`; a skill's `SKILL.md` body = `user`; the skill catalog =
  `developer`. This differs from the comment in the old prompt saying AGENTS
  rides in the developer message.
- **Markers, not prose.** `<environment_context>`,
  `# AGENTS.md instructions` … `</INSTRUCTIONS>`, `<skills_instructions>`,
  `<skill>`. All closed.
- **Structured provenance.** `content_item_kinds` marks the origin of a fragment
  (`agents_md.instructions`, `skills`, `developer_instructions`), and the harness
  uses that metadata to tell user authorization apart from context
  (`context/contextual_user_message.rs:54-84`).
- **Diff, not resend.** A section that did not change produces no update; a
  change uses the explicit sentence "These AGENTS.md instructions replace all
  previously provided…" (`context/world_state/agents_md.rs:51-58`).
- **Every surface has a limit.** Project docs are capped by
  `project_doc_max_bytes`, thread instructions at 10k tokens (rejected, not
  truncated), skill body at 8,000 bytes, tool namespace summary at 4 KiB,
  subagent roster at 8 agents / 1 KiB.
- **Truncation is deterministic and reported.** AGENTS is cut by bytes then run
  through `from_utf8_lossy` (`core/src/agents_md.rs:151-177`).

### What is worth copying

- Make the prompt data that can be selected per model; do not scatter
  `if model == …` branches through the code.
- Send the base prompt once, then rely on the recorded prefix.
- Give every context injection a marker + provenance + size limit.
- Separate the stable part from the volatile part, and diff them.
- Use progressive disclosure: show the skill name + description, load the body
  only when it is selected.

---

## 2. Harness

### Anatomy

- One `ActiveTurn` per session. `spawn_task` first cancels the old task with
  `TurnAbortReason::Replaced` (`core/src/tasks/mod.rs:301-310`), then
  `start_task` refuses if the slot is still owned by another turn
  (`:357-360`).
- `TurnContext` = per-turn configuration; `StepContext` = a frozen snapshot per
  sampling request (tools, MCP, model, environment). This separation is what
  makes the tool list and token accounting reproducible.
- `RegularTask::run_turns` calls `run_turn` as long as there is input and no
  terminal condition (`core/src/tasks/regular.rs:154-179`).
- The step loop (`core/src/session/turn.rs:557`) does: drain steer input →
  hook → budget/time reminder → take `StepContext` → build the prompt from
  history → sampling.
- `run_sampling_request` has a retry loop (`turn.rs:2123`), and
  `handle_output_item_done` starts the tool future as soon as an item finishes
  (`core/src/stream_events_utils.rs:352-420`).

### Loop control

- **No `max_steps`/`max_turns`.** A search for the constants comes back empty;
  the comment at `turn.rs:812` states the loop may run without bound as long as
  compaction works.
- Continue conditions: a tool call is pending (`needs_follow_up`),
  `end_turn == Some(false)`, or new user input. A finished reply with no tool
  call and no input ends the turn (`turn.rs:862-975`).
- The budget is guarded by the monotonic gate `RolloutWorkGate::check_start`
  (`core/src/rollout_budget/work_gate.rs:24-33`); the per-step API exists but is
  still a stub at this commit.
- Context limits: a full-window cap and an auto-compact threshold are separate
  (`core/src/session/context_window.rs:86-120`).
- Parallel tools: permission per tool (`tools/router.rs:275-279`), a
  non-parallel tool takes the write lock (`tools/parallel.rs:344-356`),
  execution is `spawn`ed (`:323`), results are collected in model order through
  `FuturesOrdered` (`turn.rs:3580-3582`). Execution therefore overlaps with
  streaming, but the transcript stays deterministic.

### Errors, retry, interrupt

- Provider retry follows `Retry-After` or exponential backoff
  (`core/src/responses_retry.rs:72`, `protocol/src/error.rs:481-490`).
- Terminal errors are never retried: `ContextWindowExceeded`, `TurnAborted`,
  `UsageLimitReached`, billing failures, and hook-denied land in the `Never`
  policy (`protocol/src/error.rs:492-541`).
- `FunctionCallError` has only two arms: `RespondToModel` and `Fatal`
  (`tools/src/function_call_error.rs:5-10`). The first becomes tool output with
  `success: false`; the second stops the turn.
- Interrupt: cancel token → wait
  `GRACEFULL_INTERRUPTION_TIMEOUT_MS = 100` (`core/src/tasks/mod.rs:87`) →
  `abort()`. A tool that did not finish is replaced with the synthetic output
  `"aborted by user after {secs}s"` (`tools/parallel.rs:530-540`).
- An interrupted turn records a marker the model can see, so the next turn does
  not hallucinate continuity (`tasks/mod.rs:123-143`).

### Persistence and telemetry

- `send_event` writes to the rollout (`session/mod.rs:2822`); a terminal event
  is preceded by `flush_rollout` (`tasks/mod.rs:492-510`).
- Tokens are counted per turn delta and emitted as `TurnTokenUsageFact`
  (`tasks/mod.rs:1029-1036`), plus span attributes and an end-to-end timer.

### What is worth copying

- Separate the turn context (mutable) from the step context (frozen).
- Do not mix tool errors and provider errors.
- Classify terminal vs transient explicitly before retrying.
- Pipeline tool calls, but order results by model order.
- Two-phase interrupt with a short grace and a model-visible marker.
- Flush state before announcing a terminal event.
- Reserve context with a hard cap separate from the compaction threshold.

---

## 3. Multi-agent

### Model

- **Agent = thread.** There is no separate agent object; its identity is
  `ThreadId` + `AgentMetadata { agent_id, agent_path, agent_nickname, agent_role }`
  (`core/src/agent/types.rs:15-20`).
- `AgentPath` is hierarchical (`/root`, `/root/task1/task1_1`); relative
  references resolve in the caller's subtree, absolute paths start at `/`
  (`protocol/src/agent_path.rs:17-72`).
- The parent link rides in the session metadata:
  `SessionSource::SubAgent(ThreadSpawn { parent_thread_id, depth, agent_path, … })`
  (`protocol/src/protocol.rs:3339-3351`).
- One tree = one `LocalAgentRuntime` (registry, mailbox, execution limiter,
  budget) (`core/src/agent/control/runtime.rs:236-244`).
- The spawn edge is persisted **before** the child is created, so a crash never
  leaves an orphan topology (`core/src/agent/control/spawn.rs:923-936`).

### Delegation

1. Spawn with `message`/`items`, optional model/effort, `fork_turns`.
2. The child inherits the parent's config, then the role layer overrides part of
   it (`agent/child_config.rs:57-128`).
3. The identity slot is taken atomically from the registry with RAII
   (`registry.rs:102-122`, `:399-408`).
4. The initial prompt is sent as an `InterAgentCommunication` of type `NEW_TASK`
   with `trigger_turn=true` (`control/api.rs:75-107`).
5. The child is a full thread; it may spawn children of its own.
6. On a terminal turn, the result is sent as `FINAL_ANSWER`
   (`control/completion.rs:28-152`), truncated to ~1,000 tokens
   (`core/src/session_prefix.rs:8-46`).
7. The result is **queued**, not used to wake the parent automatically
   (`trigger_turn=false`), so there is no ping-pong storm.

### Limits

- The V2 slot default is 4 per session including root → 3 children
  (`core/src/config/mod.rs:286`). V1 default is 6.
- `wait_agent`: min 10 s, default 30 s, max 1 hour (`config/mod.rs:287-289`).
- Depth is enforced only in V1 (`agent_max_depth`, default 1); V2 does not check
  depth at all.
- Child permissions may only narrow, never add authority
  (`agent/role.rs:1-4`, `control/spawn.rs:479-524`).

### Isolation

- **No filesystem isolation.** All agents share a directory and container; the
  prompt says so explicitly (`prompts/src/multi_agent_instructions.rs:15-19`).
- Conflicts are avoided through instructions: "disjoint write set"
  (`tools/handlers/multi_agents_spec.rs:767`) and the `worker` role.
- What is isolated: history, configuration, execution accounting, mailbox, and
  tool visibility.

### Important finding: dead documentation

`codex-rs/core/templates/agents/orchestrator.md` and
`codex-rs/core/templates/collab/experimental_prompt.md` are **not referenced by
any code**. The live orchestration text comes from three other sources:
role text (`prompts/src/model_messages/multi_agent.rs:9-47`), the mode gate
(`core/src/session/multi_agents.rs:103-113`), and runtime hints
(`prompts/src/multi_agent_instructions.rs:10-19`).

### Mode gate

- Default `ExplicitRequestOnly`: do not spawn a subagent unless the user/AGENTS/a
  skill asks for one.
- `Ultra`: proactive delegation is encouraged when the work can be parallelized.

### What is worth copying

- Agent = thread + hierarchical path; replay/resume comes for free.
- Persist the edge before spawning.
- Gate delegation through mode text that can be changed at runtime, not
  hard-coded in the tool description.
- Keep working the critical path locally; delegate sidecars.
- Tell the model how many concurrent slots exist.
- Return the result as a queued message, not an automatic turn.
- Truncate the child's report so it does not flood the parent's context.
- Make `close_agent` recursive and `interrupt` shallow.

### What not to copy

- Three live prompt surfaces + two dead files that overlap each other.
- Two completion paths (watcher + hook) with a dead branch.
- Depth control that exists only in V1.
- Prose-based file isolation on a shared filesystem; if a guarantee is needed,
  use real isolation.
- Remote identity stack (Ed25519/JWT) + message board before there is any
  cross-machine agent.

---

## 4. Tools & sandbox

Note: `docs/sandbox.md` and `docs/execpolicy.md` are each only 3 lines and point
at external documentation, so this whole section comes from the code.

### Tool contract

Tools are assembled per turn by `spec_plan.rs:121`, gated by a feature flag, the
model's capabilities (`shell_type`, `apply_patch_tool_type`), and runtime config.

| Tool                  | Function                                                    | Gate                                      |
| --------------------- | ----------------------------------------------------------- | ----------------------------------------- |
| `exec_command`        | Run a shell in a PTY, return output or a session id         | `Feature::ShellTool` + model `shell_type` |
| `write_stdin`         | Send/poll a live exec session                               | unified exec only                         |
| `apply_patch`         | Add/update/delete/move a file via the Lark grammar          | `apply_patch_tool_type`                   |
| `update_plan`         | Replace the task plan                                       | `update_plan_enabled`                     |
| `request_user_input`  | Structured multiple-choice question                         | experimental                              |
| `request_permissions` | Ask to widen the sandbox for one call                       | `Feature::RequestPermissionsTool`         |
| `view_image`          | Attach a local image                                        | `Feature::ViewImage`                      |
| `web_search`          | Hosted search                                               | `web_search_mode != Disabled`             |
| `tool_search`         | Find a deferred tool                                        | `supports_search_tool`                    |
| MCP resources         | list/read resource & template                               | an MCP server exists                      |
| MCP tools             | Each server tool becomes a namespaced function              | server config                             |
| Multi-agent           | `spawn_agent`, `send_message`, `wait_agent`, `list_agents`  | `collab_tools_enabled`                    |
| Code Mode             | `exec`/`wait` wrap JS                                       | `ToolMode::CodeMode`                      |

### Execution and output shaping

- The default `exec_command` timeout is **10 seconds** (`core/src/exec.rs:67`),
  yield is clamped to 250 ms–30 s, maximum 64 unified-exec processes.
- Output is limited **twice**: a symmetric 1 MiB head/tail capture buffer that
  drops the middle and records `omitted_bytes`
  (`utils/head-tail-buffer/src/lib.rs:11-34`), then rendering adds a marker and
  `Warning: truncated output (original token count: N)`
  (`unified_exec/output.rs:37-70`).
- The default token budget for output is **10,000**.
- The response to the model uses a deterministic header: exit code, wall time,
  line count, then `Output:` (`core/src/tools/context.rs:587-637`).
- Durable history is tighter: **64 KiB** for command output and MCP results,
  with a persistence marker (`rollout/src/policy.rs:17-20`).
- Timeout and failure are given as text the model can read, not just an error
  (`core/src/tools/mod.rs:133-142`).

### Sandbox matrix

| Platform | Mechanism                                                                                                                                                            | Evidence                                          |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| macOS    | Seatbelt, starting from `(deny default)`; only exec/fork/signal in the same sandbox and writes to root are allowed                                                   | `sandboxing/src/seatbelt_base_policy.sbpl:8-19`   |
| Linux    | `bwrap` + `--new-session --die-with-parent`, root bind, private `/dev`, new user/IPC namespace, `--unshare-net` when network is off, seccomp + `PR_SET_NO_NEW_PRIVS`   | `linux-sandbox/src/bwrap.rs:265-300`, `:340-370`  |
| Windows  | restricted token or MXC                                                                                                                                              | `protocol/src/sandbox.rs:29-35`                   |
| None     | only when policy says a sandbox is unnecessary; escalation needs approval                                                                                            | `sandboxing/src/manager.rs:422-431`               |

Two policy layers: the old `SandboxPolicy` (`read-only`, `workspace-write`,
`danger-full-access`) and the new `PermissionProfile` (`Managed`, `Disabled`,
`External`) that degrades into `FileSystemSandboxPolicy`
(`protocol/src/permissions.rs:610-652`).

Important detail: inside a writable root, the paths `.git`, `.agents`, `.codex`,
and `.aws` stay **read-only** because they can be used to raise privilege
(`protocol/src/permissions.rs:891-894`). Linux also closes unreadable ancestors
before bind-mounting something writable (`bwrap.rs:600-640`).

### Approval and exec policy

- Modes: `UnlessTrusted`, `OnRequest` (default), `Granular`, `Never`
  (`protocol/src/protocol.rs:1181-1204`).
- Per-call decision: `Never` skips; `OnRequest`/`Granular` ask for approval while
  the filesystem policy is still `Restricted`; `UnlessTrusted` always asks.
  `Granular` can raise that to `Forbidden` (`core/src/tools/sandboxing.rs:208-244`).
- Command rules are evaluated first through Starlark
  `prefix_rule(pattern=…, decision=…)`, `network_rule`, and `host_executable`
  (`execpolicy/src/parser.rs:334-430`).
- Dangerous or unclassifiable commands **fail closed**: prompt if approval is
  allowed, forbid in `Never` mode. Detection looks through wrappers (`env`,
  `trap`, etc.) and stops at depth 8
  (`shell-command/src/command_safety/is_dangerous_command.rs:35-50`).
- Hooks run before the reviewer; a hook denial always wins, and a managed
  checkpoint still needs a human even when the hook allows it
  (`core/src/tools/approvals.rs:604-660`).

### MCP

- Tool names are sanitized, namespaced, hashed, and deduplicated down to ≤128
  bytes; the original name is kept for the protocol call
  (`codex-mcp/src/tools.rs:129-135`).
- Events and results are capped at 1 MiB; durable results at 64 KiB; stdio
  frames at 8 MiB; catalog at 100 pages / 2,048 items / 64 KiB cursor.
- Approval is derived from the tool's annotations (destructive/open-world) and
  the per-server mode (`core/src/mcp_tool_call.rs:2084-2128`).
- Credentials are provided through an environment variable reference, with an
  explicit warning that the command line can be inspected
  (`config/src/mcp_types.rs:705-718`).

### Security lessons worth copying

1. Gate capabilities structurally (feature/model/policy), not through prompt
   text.
2. Deny by default, then allow narrowly.
3. The sandbox is the security boundary; approval is UX.
4. Fail closed when classification fails.
5. Execution without a sandbox must be an explicit, approved escalation.
6. Protect toolchain metadata (`.git`, `.codex`, `.agents`, `.aws`).
7. Limit output at every layer and say what was dropped.
8. Namespace + hash tool names from untrusted servers.
9. Do not let automation replace a human checkpoint.
10. Treat an MCP server as untrusted input.

Honest note: Codex's default environment sanitization is actually
`ignore_default_excludes: true` (`config/src/config_types.rs:273-283`), so the
`*KEY*`/`*TOKEN*` protection is **opt-in**, not the default. Do not copy the
claim "the environment is always filtered" without reading the config.

---

## 5. Context, budget, compaction

### Context cycle

- The model history is a single ordered `Vec<ResponseItemEnvelope>` in
  `ContextManager` (`core/src/context_manager/history.rs:125-170`).
- Compaction can happen at four boundaries: **PreTurn** before the user message
  is recorded (`core/src/session/turn.rs:274-286`), **MidTurn** after one round
  of tools (`turn.rs:796-860`), **PostTurn** after the reply (`turn.rs:920-970`),
  and **StandaloneTurn** when the user asks for it.
- Reasons: `UserRequested`, `ContextLimit`, `ModelDownshift`, `CompHashChanged`
  (`analytics/src/facts.rs:462-468`).
- Compaction is a **checkpoint**, not a deletion: it installs
  `replacement_history` + `CompactedItem` (message, history, window number, token
  snapshot, resume metadata) (`core/src/session/mod.rs:5296-5330`).
- There are three implementations: a local summary, remote compaction V2 on the
  server, and a window reset based on the token budget with no summary
  (`core/src/compact_token_budget.rs:22-38`).

### Budget math

- Effective window = `context_window * effective_context_window_percent / 100`,
  default **95%** (`protocol/src/openai_models.rs:407-409`, `:571`).
- Auto-compact turns on at `min(config_limit, 0.9 * context_window)`
  (`openai_models.rs:575-586`).
- Two scopes: `Total` (the whole active context) and `BodyAfterPrefix` (only the
  growth after the carried prefix) (`protocol/src/config_types.rs:61-67`).
- Hybrid accounting: the last `total_tokens` from the server + an estimate of
  tokens since that report (`context_manager/history.rs:1286-1310`). The estimate
  uses 4 bytes/token.
- The post-turn threshold uses its own percentage; background compaction
  defaults to 65%.

### Compaction policy

- The summary prompt is a handoff: "You are performing a CONTEXT CHECKPOINT
  COMPACTION… write a summary for the next LLM"
  (`prompts/templates/compact/prompt.md`).
- The replacement history keeps pinned items + the most recent user messages up
  to `COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000` (`core/src/compact.rs:69`), then
  appends the summary at the end and inserts the canonical initial context before
  the last user message.
- Remote V2: the client sends `ResponseItem::CompactionTrigger {}` and the server
  summarizes; history is rebuilt from pinned items + the latest user/agent
  messages with `RETAINED_MESSAGE_TOKEN_BUDGET = 64_000`
  (`core/src/compact_remote_v2.rs:98`).
- Speculative async compaction runs before the threshold, so the foreground
  usually does not pay the summary latency.
- Failure: `ContextWindowExceeded` during local compaction → drop the oldest
  items and retry; a post-turn failure must not discard an already finished
  answer.

### Truncation (numbers already corrected)

| Cap                                | Value                                       | Source                                                                           |
| ---------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| Default tool result for the model  | **10,000 bytes**, ×1.2 serialization allowance | `protocol/src/openai_models.rs:1239`, `utils/output-truncation/src/lib.rs:48-52` |
| Unified-exec live output           | 10,000 tokens / 1 MiB, 64 processes         | `core/src/unified_exec/mod.rs:75-78`                                             |
| Persisted command/MCP result       | 64 KiB                                      | `rollout/src/policy.rs:17-18`                                                    |
| Tool rejection message             | 900 tokens                                  | `core/src/tools/events.rs:37`                                                    |
| Inter-agent report                 | 1,000 tokens (900 on error)                 | `core/src/session_prefix.rs:9-11`                                                |
| User message retention when compacting | 20,000 tokens                           | `core/src/compact.rs:69`                                                         |
| Remote compaction retention        | 64,000 tokens                               | `core/src/compact_remote_v2.rs:98`                                               |

Note: this table corrects the earlier report that said "10,000 tokens" for the
default tool result. The code is `TruncationPolicyConfig::bytes(10_000)` — bytes,
not tokens. The 10,000 token figure applies only to unified-exec output.

Truncation that still overflows rewrites the **newest** tool output first until
the estimate fits, skips pinned items, and replaces it with
`"Output exceeded the available model context and was truncated"`
(`core/src/compact_remote_history.rs:112-206`).

### Resume and memory

- A session is persisted as typed JSONL (`RolloutItem`): session meta, response
  items, `Compacted`, turn context, token usage, world state
  (`history/src/lib.rs:424-449`).
- Resume picks the **latest complete checkpoint** and replays the suffix after
  it; it never continues from an old checkpoint
  (`core/src/session/rollout_reconstruction.rs:62-100`).
- Memory is an async pipeline separate from the window: extraction per rollout
  then consolidation into `~/.codex/memories/`; on read only a 2,500-token
  summary is injected, with a 20,000-token read cap.

### What is worth copying

- A window budget that is **usable**, not nominal: leave ~5%, compact at 90%.
- Trust the server's usage; estimate only the delta.
- Make compaction a checkpoint with a replacement history, not a silent delete.
- Keep the incoming user message when compacting before a turn.
- Compact in the middle of the loop, between tool calls, not only between user
  turns.
- Do not lose a finished answer because a post-turn compaction failed.
- Keep structural pairs (tool call + output) intact.
- Cap output when it is written, and state the original size + line count.
- Use a different retention budget per item class, not one global cap.
- Separate durable history (full fidelity) from the history the model sees.

---

## 6. Gap analysis: our `assistant-agent`

Compared with `assistant-agent/src/{run,context,openai}.rs` and
`lib/platform/assistant/instructions.ts`.

| Area                    | Codex                                  | Ours                                         | Assessment                                                        |
| ----------------------- | -------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------- |
| Prompt                  | per-model data, diffable sections      | one TS string, sent every step               | Fine. Stable prefix → provider cache still works                   |
| One active turn         | slot + `Superseded`                    | one run per SSE, `CancelOnDrop`              | Equivalent for the chat use case                                   |
| Loop limit              | no `max_steps`, budget gate            | `max_steps` 8 (clamped 1–16) + timeout       | Safe, but stops silently                                           |
| Tool vs provider error  | `RespondToModel` vs `Fatal`            | `ToolResult ok:false` vs `Event::Error`      | **Already correct**                                                |
| Provider retry          | terminal vs transient classification   | 3x for 408/409/425/429/5xx                   | Partial: 429 quota is retried too, `Retry-After` >10 s ignored     |
| Parallel tools          | per-capability, ordered results        | sequential                                   | Not a problem: our tools are read-only and fast                    |
| Cancellation            | 2 phases, 100 ms grace, marker         | `select!` drops the future                   | Equivalent; the marker is unnecessary for single-turn chat         |
| Compaction              | checkpoint summary + 20k retention     | cut tool output then drop the oldest turn    | **Biggest gap**: evidence is lost permanently                      |
| Budget                  | server usage + delta, 95%/90%          | estimate 3.5 char/token + overhead calibration | Adequate                                                         |
| Truncation              | cap per class + original-size warning  | `max_tool_result_chars` + marker             | Partial: the marker does not state the original size               |
| Persistence             | rollout JSONL, resume checkpoint       | Control Plane stores messages per turn       | Different architecture, no need to match                           |
| Memory                  | async pipeline                         | none                                         | Not needed                                                         |
| Sandbox                 | OS-level                               | no execution                                 | Not relevant                                                       |
| Multi-agent             | thread tree                            | none                                         | Not needed for read-only chat                                      |

### Fix priority

**P1 — Compaction with a summary (not a drop).**
When the budget is exceeded, call the model with the checkpoint prompt to
summarize the old turns, replace them with one summary message + keep the newest
suffix (including tool call/output pairs), then insert the notice as it is today.
Fall back to the drop behavior when the summary call fails. This closes the
biggest gap: losing evidence from a long conversation.

**P2 — Stop `max_steps` explicitly.**
When `steps >= max_steps`, send a final message explaining that the step limit
was reached and suggesting a narrower question, not just
`Event::Done { reason: "max_steps" }`.

**P3 — Classify 429.**
Do not retry a 429 whose body mentions quota (`insufficient_user_quota`) or a
permanent admission failure; honor a long `Retry-After` with a "try again later"
message. This directly answers this afternoon's 13:42 incident.

**P4 — An informative truncation marker.**
Include the original size and line count in the marker, like Codex, so the model
knows how much is missing.

**P5 — Result budget per tool class.**
`platform_overview` and `infrastructure_health` have different shapes; one global
cap either truncates the cheap tool or lets the expensive one flood the context.

### What not to copy

- The multi-agent tree, memory pipeline, remote compaction, and rollout JSONL —
  all of them answer Codex problems this read-only admin chat does not have.
- The three overlapping prompt surfaces and the dead prompt files.
- Sandbox/approval: we execute nothing.

---

## 7. Implementation status

The three lessons with the biggest impact are already applied to
`assistant-agent`:

| Priority | Change                                                                                                                                                    | Location                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| P1       | Summarizing compaction: old turns are replaced with a model-written checkpoint instead of dropped; trimming is only a fallback when the summary call fails | `assistant-agent/src/run.rs` (`compact_for_window`, `summarise`), `assistant-agent/src/context.rs` (`split_for_summary`, `transcript`) |
| P2       | `max_steps` no longer stops silently: the run sends a closing sentence that names the step limit                                                           | `assistant-agent/src/run.rs`                                                                                                           |
| P3       | 429/403 quota or billing is terminal (no retry) with a message that names the cause; a `Retry-After` over 10 seconds is reported, not waited out             | `assistant-agent/src/openai.rs` (`quota_exhausted`, `retry_after_raw`)                                                                 |

What was **not** taken, and why: the multi-agent tree, the async memory pipeline,
remote compaction, rollout JSONL, and the OS sandbox — all of them answer Codex
problems this read-only admin chat does not have.

---

## 8. Round 2

The follow-up study on the same commit is in [`round-2.md`](round-2.md): five
areas (tool surface, model loop, context, persistence, safety), a gap analysis
against our code at `00079f4`, and priorities P6–P11. Its three main findings:
read-only is not enforced in the database yet, a tool argument of the wrong type
falls silently to the default, and the agent loop still has no end-to-end test
with a fake provider.
