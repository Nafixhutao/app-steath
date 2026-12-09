# Database private by default, public proxy opt-in

A Database can only be reached from Services inside the same Project by default. Internet access is provided as an opt-in TCP proxy per Database with an allowlist. We chose this so the default is safe without removing the ability for users to connect external applications; the consequence is a need for a proxy service, rate limiting, and access auditing.

> **Updated by [ADR-0012](0012-shared-database-servers.md).** The "private" default still holds and is now stricter: the Public Database Proxy is removed for every engine, because a single listener on a shared server would publish every tenant. The proxy section above only applies to the old per-Database model.
