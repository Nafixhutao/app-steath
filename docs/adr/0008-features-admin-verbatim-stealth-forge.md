---
status: superseded by ADR-0015
---

# `features/admin` as a verbatim copy of stealth-forge

The entire Platform Admin UI in `features/admin/**` was kept byte-identical to its source in stealth-forge, including the hardcoded color tokens and the original comments. The purpose was visual parity and easy resyncing: every locally changed file becomes a conflict when upstream changes, and every "tidied" token makes two different consoles with nobody able to decide which is right. The consequence is that adaptation always happens on the paas side — `app/admin/**` pages may change import paths, pass `className` or props, or rearrange composition, but never edit a Forge file. Differences that cannot be resolved from the call site have to be treated as a new product decision, not as code cleanup.

## Amendment 2026-11-28

The local copy is now normalized by Prettier (`printWidth: 100`) so the whole repo passes `npm run format:check`. Byte parity with stealth-forge is no longer a requirement; what is kept is parity of behavior, markup, and visual tokens. When resyncing from upstream: copy the Forge file, then run `npx prettier --write features/admin`. Adaptation still happens only in `app/admin/**`.
