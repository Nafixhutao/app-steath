# Architecture Review — 16 November 2026

> **Historical snapshot.** This review was done on the Next.js Control Plane that now lives on the `archive/legacy-nextjs-tree` branch. The eight candidates below were already executed in that tree; their replacement is Laravel for Rust (ADR-0015).

Source: `docs/architecture-review-20261116.html` (a report of 8 candidates, produced from a control plane architecture review session).

## Execution status

All 8 candidates were executed one by one, each on its own branch, gated (tsc / lint / build / test with a scratch PostgreSQL), deployed, spot-checked, then fast-forward merged to `main` and pushed.

| #   | Candidate                                            | Result       | Commit        |
| --- | ---------------------------------------------------- | ------------ | ------------- |
| B   | Dead code and dead files                             | −2,957 lines | (initial squash) |
| F   | `lib/platform/api.ts` module (`withOrg`/`withAdmin`)  | +445/−193    | `c21ae80`     |
| D   | Platform domain module consolidation                  | +717/−884    | (3 commits)   |
| C   | `useResource` hook + `getError` (17 panels)           | +1187/−672   | (2 commits)   |
| A   | One HTTP transport (`lib/platform/http.ts`)           | +210/−299    | `d8d86dd`     |
| E   | Scheduler + worker registry                           | +407/−178    | `5f421c6`     |
| G   | Admin SQL out of the route handler                    | +1344/−744   | `edcb783`     |
| H   | One shared time formatter                             | +30/−40      | `aebb02a`     |

## Findings outside the plan

The candidate G tests found two latent bugs in admin routes that previously had no coverage, both fixed in commit `edcb783`:

1. `db-metrics`/`redis-metrics` selected a `"timestamp"` column that does not exist in the table (`capturedAt`) — the endpoint would 500 as soon as a sample was stored.
2. `GET /api/admin/incidents` called `.toISOString()` on an ISO string produced by `jsonb_agg` — the endpoint 500s for any incident that has events.

## Corrections to the report

- The "38 duplicate types" claim (candidate A) was not verified — there is no console OpenAPI contract; the only one is `contracts/generated/agent.d.ts`.
- Candidate H: the real duplication was only 7 copies of `formatTime`; `formatSize`, `megabytes`, and `shortCommit` had one copy each. The parts in `features/admin/**` were not touched (the ADR-0008 guard).

## Small candidates (16 November follow-up)

Two of the three "Small candidate" items were executed after the report was archived:

1. `QUOTAS` is imported directly from `quota-limits` in `services.ts` and `projects.ts` — one path for one constant (`685b417`).
2. The `ApiError` re-export in `api.ts` was removed; all 25 route files import directly from `api-error.ts` (`7ea3ec1`).

The third item (the `features/admin/data/admin-read-model/queries.ts` barrel) stays where it is because of the ADR-0008 guard.

## CI fixes

CI was red for 11 runs in a row before this session: `tsc --noEmit` ran on a clean tree without the `RouteContext` route types (a global that only exists after `next dev`/`next build`/`next typegen`). The fix: `next typegen` is inserted at the start of the `ci` script (`cc29c8b`); CI went green again.

## Boundaries kept

`features/admin/**` and `app/globals.css` stayed byte-identical to stealth-forge (ADR-0008); the `git diff main -- features/admin app/globals.css` guard was empty on every commit.
