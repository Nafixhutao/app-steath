# Docker containers as the isolation boundary

Every Service and Database runs as a Docker container with CPU/RAM limits, a network bridge per Project, and hardening (non-root, no privileged mode, read-only rootfs where possible). We chose Docker rather than microVMs because it is enough to validate the product and far simpler on one VPS; the consequence is that the security isolation is weaker than microVMs, so the upgrade path to gVisor/Firecracker has to stay open.
