# The Codex-backed AI Agent runtime. One process owns every agent session on
# this node: it clones a bare mirror per repository, hands each session its own
# `git worktree`, and runs `codex exec --json` inside it.
#
# Build context is `./agent-runtime`, so the Rust toolchain never sees
# node_modules, .next or the Go module.
#
# Codex itself is a Node launcher around a native binary; the runner is
# `node:24-bookworm-slim` (the same Node major as the Control Plane image) with
# `git` because the runtime shells out to it for mirrors and worktrees.

FROM rust:1-bookworm AS builder

WORKDIR /app

# Dependencies are compiled from the lockfile first, so editing a source file
# does not rebuild axum, tokio and friends.
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src \
    && printf 'fn main() {}\n' > src/main.rs \
    && cargo build --release --locked \
    && rm -rf src

COPY src ./src
RUN touch src/main.rs && cargo build --release --locked

# Pinned: the runtime parses the JSONL schema of this Codex release, and the
# provider config it writes (`wire_api = "responses"`) is validated by it. The
# prompt file is fetched from the same tag so the model catalog entry the runtime
# writes keeps Codex's own base instructions instead of inventing new ones.
FROM node:24-bookworm-slim AS codex
ARG CODEX_VERSION=0.172.0
RUN npm install --global --no-audit --no-fund @openai/codex@${CODEX_VERSION}

FROM node:24-bookworm-slim AS runner
ARG CODEX_VERSION=0.172.0

# `git` clones and diffs the workspace; `ripgrep` is what Codex uses to search
# it; `curl` backs the healthcheck and `ca-certificates` makes HTTPS clones and
# the model provider work. `openssh-client` is deliberately absent: v1 accepts
# public HTTPS repositories only.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git ripgrep \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home --home-dir /home/agent agent \
    && mkdir -p /var/lib/stealth-agent-runtime \
    && chown -R agent:agent /var/lib/stealth-agent-runtime \
    && git config --system user.name "Stealth Agent" \
    && git config --system user.email "agent@stealth.local"

COPY --from=codex /usr/local/lib/node_modules/@openai /usr/local/lib/node_modules/@openai
RUN ln -s ../lib/node_modules/@openai/codex/bin/codex.js /usr/local/bin/codex \
    && codex --version \
    && mkdir -p /usr/local/share/stealth \
    && curl -fsSL "https://raw.githubusercontent.com/openai/codex/rust-v${CODEX_VERSION}/codex-rs/models-manager/prompt.md" \
        -o /usr/local/share/stealth/codex-base-instructions.md \
    && test -s /usr/local/share/stealth/codex-base-instructions.md

COPY --from=builder /app/target/release/stealth-agent-runtime /usr/local/bin/stealth-agent-runtime

USER agent
ENV HOME=/home/agent \
    CODEX_HOME=/var/lib/stealth-agent-runtime/codex

EXPOSE 8790

ENTRYPOINT ["/usr/local/bin/stealth-agent-runtime"]
