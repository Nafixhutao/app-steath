---
status: superseded by ADR-0006
---

# One shared MySQL cluster for user databases

Databases sold to users run on one shared MySQL cluster. Each Project gets one Database and one Database User with limited grants, instead of its own container or MySQL instance. This cuts cost and speeds up provisioning; the consequences are that isolation is logical, there is a noisy-neighbor risk, and backup/restore has to happen per database.
