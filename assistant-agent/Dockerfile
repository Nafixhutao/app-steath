# The Console Assistant agent. It is a separate process from the Control Plane
# because the agent loop is Rust: it holds the provider credential, streams tokens,
# and enforces the context budget. Its read-only tools query PostgreSQL directly
# (`src/local_tools.rs`); the signed tool endpoint on the Control Plane is only a
# fallback, so this process does hold a database connection.
#
# Build context is `./assistant-agent`, not the repository root, so the Rust
# toolchain never sees node_modules or .next.

FROM rust:1-bookworm AS builder

WORKDIR /app

# Dependencies are compiled from the lockfile first, so editing a source file
# does not rebuild the whole dependency graph.
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src \
    && printf 'fn main() {}\n' > src/main.rs \
    && cargo build --release --locked \
    && rm -rf src

COPY src ./src
RUN touch src/main.rs && cargo build --release --locked

FROM debian:bookworm-slim AS runner

# `ca-certificates` is required for the HTTPS provider and for the tool callback
# when it is given an https URL; `curl` backs the healthcheck.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home assistant

COPY --from=builder /app/target/release/stealth-assistant /usr/local/bin/stealth-assistant

USER assistant
EXPOSE 8082

# ASSISTANT_LISTEN binds 0.0.0.0 inside the Compose network; the port is never
# published to the host.
ENTRYPOINT ["/usr/local/bin/stealth-assistant"]
