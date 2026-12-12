# The Node Agent stays a separate process and image

`agent-rs/` stays its own container, with its own crate, Dockerfile, and CI job. It is not merged into the Control Plane binary, and the Control Plane never holds the Docker socket. This decision applies to the current single-node topology and to adding more nodes later.

The only process allowed to touch `/var/run/docker.sock` is the Node Agent. The Control Plane serves public HTTP, Member cookies, and Inertia; the Node Agent is only reached at `http://agent:8081` with a bearer token and has no public port. Merging them would mean one RCE on the web surface becomes full control of the host, because the Docker socket is practically equivalent to root. That boundary cannot be compensated for with code review or a configuration flag.

## Why not one workspace with two entrypoints

The shape seriously considered: one Cargo workspace and one image with two entrypoints, `laravel serve` and `laravel agent`, still run as two containers with different privileges. The security boundary would be the same, and the operations slightly more compact.

Rejected because the benefit is only tidiness while the cost is real:

- The internet-facing Control Plane image would have to carry the Docker CLI, `trivy`, shared database credentials, and the provisioning tools. Right now the public image is 253 MB without any of that; the Agent image is 677 MB and is never exposed.
- The two sides have different release cycles and loads. A stuck tenant Build or a heavy scan must not hold back web requests, and deploying the Control Plane must not touch tenant containers. Two images make that separation the default instead of the result of operator discipline.
- Merging the workspace means every dependency change on one side recompiles the other, even though `agent-rs/` already has its own lockfile and is compiled with a different toolchain and release flags.
- Infrastructure credentials (`MYSQL_ROOT_PASSWORD`, `PGDB_POSTGRES_PASSWORD`, `MINIO_ROOT_*`) only need to exist in the Node Agent environment. One shared image makes them far easier to leak into a process handling User cookies.

The remaining cost of this separation is already small: `docker compose up -d` starts both, and the contract is explicit in `contracts/agent.openapi.yaml` and `src/platform/node_agent.rs`.

## Consequences

- Every Docker operation, Build, Caddy routing change, Database/Bucket provisioning, scan, and host metric must have a named operation in the Node Agent and be reflected in the OpenAPI contract. The Control Plane must not add a direct Docker path, including through the `docker` CLI inside its container.
- A new endpoint must be added to `contracts/agent.openapi.yaml`, `agent-rs/src/api/contract.rs`, and the client in `src/platform/node_agent.rs` in one change.
- A Node Agent failure shows up as an operation failure (`502`/`409`), not as a Control Plane panic. Conversely, the Control Plane can be restarted without stopping tenant containers.

## When to revisit

This decision is reopened only if one of these happens:

- The Node Agent needs to scale separately from the Control Plane, for example one Control Plane managing many nodes with different loads.
- `agent.openapi.yaml` repeatedly drifts from the implementation, so the seam costs more than the separation.
- The Node Agent load shrinks until it no longer needs privileged tools, so its image could be merged without enlarging the attack surface.

As long as none of those has happened, merging only adds risk without a benefit the User can feel.
