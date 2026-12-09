# Anti-Slop Audit — Combined Summary

Date: 2026-12-04 · Skills: `antislop` (core) + `antislop-ui` (installed from `github.com/miqdadbadjuber/anti-slop`) · Mode: static audit, read-only, no build/browser.

Detailed reports:

| Area | File | Findings |
|---|---|---:|
| Admin (16 pages + components) | `admin-pages.md` | 19 (8H / 7M / 4L) |
| Tenant & shared (17 pages) | `tenant-pages.md` | 25 (7H / 11M / 7L) |
| Public/Auth + performance | `public-and-perf.md` | 32 (8H / 13M / 11L) |
| **Total** | | **76 (23H / 31M / 22L)** |

There are 23 High findings, but only a few are truly standalone: the rest are the same systemic pattern repeated across 3 areas (text contrast, shells with no mobile path, document `lang`, field labels, em dash). After deduplication there are **±28 real problems**.

---

## 1. P0 — Bugs and Hard Gate violations

### 1.1 The password-reset success flash is never rendered (PUB-09)
- `src/http/handlers/passwords.rs:38` sends `Redirect::back().with("status", …)`, and `src/http/middleware/handle_inertia_requests.rs:10` already shares it as the `status` prop.
- `resources/js/pages/Auth/ForgotPassword.tsx` never reads that prop (grep = 0). After submitting, the screen looks identical → the user thinks it failed and sends again.
- Fix: read `usePage().props.status`, render `role="status"` above the form (the pattern already exists in `AbuseReport.tsx:22-26`).

### 1.2 Secondary text contrast fails WCAG AA (ADM-01, TEN-01, PUB-01/02)
- `text-zinc-500` = 4.12:1 (3.97:1 on the `#0e0f10` card) and `text-zinc-600` = 2.58:1 (2.48:1) on 9.5–13 px text over `#08090a`. The normal-text threshold is 4.5:1.
- 62 spots in admin + dozens in tenant/public: table headers, timestamps, user emails, page descriptions, auth footers.
- Mechanical fix: informative text → `text-zinc-400` (7.78:1), `zinc-500` only for icons/lines, `zinc-600` only for disabled.

### 1.3 A `lang="en"` document for an Indonesian UI (ADM-19, TEN-19, PUB-18)
- `resources/views/app.html:2`. One attribute, affecting the whole document (screen reader + automatic translation).
- Fix: `lang="id"`.

### 1.4 Shells with no mobile path (ADM-04, ADM-05, TEN-05)
- `components/console-shell.tsx:74` — 11 links in an `h-14` header with no wrap/menu → the page scrolls horizontally below ~900 px.
- `components/admin-shell.tsx:95-119` — 16 flat links become 3–4 sticky rows (~160 px) at 375 px, ~31 px targets, the active state only a tint.
- Fix: `hidden md:flex` + a mobile trigger (`<details>`/sheet), `aria-current`, `min-h-11` targets.

### 1.5 Forms and tables with no accessible semantics/names (ADM-06, TEN-21, PUB-11)
- Admin: 4 provider inputs, model select, Abuse/Incidents status select, search input — placeholder-only; 0 `aria-*` across 21 files.
- Tenant: an unlabeled search input; a `Save` button nested inside a `<label>` (`Services/Show.tsx:209-224`); the Database/Backup lists are `div` grids with no `<table>`.
- Auth: validation errors have no `aria-describedby`/`aria-invalid`/`role="alert"` (only Login has `aria-invalid`).

### 1.6 Ad-hoc modals with no Escape/focus trap (TEN-07)
- 6 modals (`Projects/Index.tsx:144`, `Projects/Show.tsx:797`, `EnvironmentVariables/Index.tsx:289`, `Backups/Index.tsx:190`, `Settings/Index.tsx:191`, `Services/Show.tsx:472`), with no `role="dialog"`, `aria-modal`, `onKeyDown`; the Settings modal does not even have a close button.
- Fix: one shared `Modal` component (see §2.1).

### 1.7 Missing control affordances (ADM-11, ADM-12)
- `cursor-pointer` appears only 2 times; every `<button>` shows an arrow cursor.
- The primary `bg-[#f6821f]` button has no `hover:`/`active:` (AiChat, Incidents) — the only buttons that do not react.
- Touch targets 13–40 px: the archive "×" button is 13 px (`Admin/AiChat.tsx:613`), the public controls are 38–40 px (`AbuseReport.tsx:4,116`), below 44 px.

### 1.8 Wrong information, not just untidy
- `Dashboard.tsx:240-260` renders `usage.totals.cpu ?? 0` → "not measured" shows as 0 usage out of capacity.
- `Projects/Index.tsx:28` hardcodes the quota `3`/`2`/`1`; the Create button is disabled even when the server quota differs.
- `Usage/Index.tsx:138-143` uses an invented denominator `databases + 1` → a 50% bar means "3 of 6" while the label says "3".

### 1.9 The Error page is a dead end (PUB-15)
- `resources/js/pages/Error.tsx:11-17` — white, no `h1`, no link back, in a product that is dark everywhere. It is reached through `handle_inertia_requests.rs:15`, so it is a high-frequency page after login.

### 1.10 Em dash as a placeholder (ADM-17, TEN-18)
- 18 occurrences of U+2014 as an empty-value glyph (timestamp, error, provider, commit, health path). Hard Gate R-02 is absolute; the cosmetic fix is `-` or an honest word ("none yet", "not available", "not measured yet").

---

## 2. P1 — System consistency (the root of most Medium findings)

### 2.1 No shared primitives yet
The same markup is copied and then drifts:

| Element | Variants | Example |
|---|---|---|
| Primary button | 3+ (32/34 px height, padding, different hover, one `bg-amber-500`) | `Dashboard.tsx:137`, `Projects/Show.tsx:163`, `Services/Show.tsx:246` |
| Status badge | 4 shapes for the same meaning | `Dashboard.tsx:318`, `Services/Show.tsx:136`, `Organizations/Index.tsx:56`, `Members/Index.tsx:216` |
| Empty state | 6 paddings + 4 title sizes | `Dashboard.tsx:185`, `Projects/Index.tsx:87`, `Services/Index.tsx:69`, `Backups/Index.tsx:116` |
| Modal | `max-w-md` vs `max-w-lg`, with/without `✕` | `Projects/Index.tsx:145` vs `Settings/Index.tsx:192` |
| Status map | 5 copies, mixed English/Indonesian labels | `Dashboard.tsx:59-66`, `Deployments/Show.tsx:33-49`, `Services/Show.tsx:65-81`, `Services/Index.tsx:27-43`, `Projects/Show.tsx:81-97` |
| Stat card | 3 variants | `Dashboard.tsx:75`, `Usage/Index.tsx:255`, `Backups/Index.tsx:256` |
| Panel | `rounded-xl` vs `rounded-lg` at the same level | `AiAgent/Index.tsx:272,283,340,376` |
| Auth card | 3 widths, 2 radii, 3 `h1` sizes, 2 brand alignments | `Login.tsx:28` vs `Register.tsx:17` |

Fix: one `components/ui.tsx` (class strings from TS, allowed by AGENTS.md) holding `Button`, `Stat`, `Badge`, `Empty`, `Modal`, `Field`, `statusLabel` — then migrate incrementally per page. That alone removes the 4 badge variants, the 6 empty states, and the label drift.

### 2.2 A 15-step arbitrary type scale (TEN-15)
`9.5 → 24 px` half-pixels; three `h2` styles at the same level; uppercase labels used in only some sections. Lock 6 steps: 11 / 12 / 13 / 15 / 20 / 24.

### 2.3 Aimless decoration on the Auth pages (PUB-03/04/05, PERF-07)
An identical recipe on 4 pages: near-black + radial orange glow + glass card + (Login) a masked 44 px blue grid, plus a 60–70 px shadow. No hierarchy is served; the blur on a 90% opaque card only pays for compositing.
Fix: a solid surface, one accent on the wordmark/focus ring, drop the grid and shadow.

### 2.4 External fonts block render, with no `font-display` (PERF-01/02, PERF-03)
`resources/views/app.html:6-7` loads Bunny stylesheets in `<head>`; the returned CSS has no `font-display` (verified with fetch), plus `instrument-serif` is loaded even though `font-serif` is unused.
Minimal fix: `&display=swap`, drop the serif; better, self-host two woff2 files + `preload`.

### 2.5 Dead payload (PERF-05, PUB-17, TEN-16)
`/` redirects to `/login` (`src/routes/web.rs:11`) and `welcome.rs` is not routed, but the build still ships `terrain.js` 165 KB + `sky.webp` 167 KB + the `Welcome` chunk (~340 KB) and the dead Rust handler. Delete the page, the assets, and the handler.

### 2.6 Monolithic entry chunk (PERF-04)
`app-D2h0ByLx.js` 351 KB raw / 108 KB gzip loads React+ReactDOM+Inertia inline; `vite.config.ts` has no `manualChunks`. The page chunks are already healthy (40 entries, largest 20 KB). A vendor split keeps the vendor hash stable across deploys.

### 2.7 Icons/language/format that do not speak with one voice
- The admin nav is still English ("Overview", "Runs", "Workers") in an Indonesian UI (ADM-18).
- `Admin/Settings.tsx` and `Admin/Providers.tsx` show the same OAuth/Email table (content duplication, C-3).
- `title` is used as the only button name (ADM-10, TEN-23); the AiAgent tabs lack `role="tab"`/`aria-selected`.
- `animate-pulse` with no `motion-reduce` (ADM-15); `motion-reduce:` is absent from the whole JS bundle.

---

## 3. P2 — Quality, identity, and performance that need an owner decision

- **The admin Dashboard is 8 equal stat cards** (ADM-07); the job of this screen — "what is broken" (failed Jobs, unhealthy Nodes, failed Deployments) — has no ranking.
- **AiChat**: the conversation list grows with no `max-h` (ADM-09), the whole transcript re-renders per token + `key={index}` (ADM-16, not measured), LogStream keeps 2000 lines.
- **Identity**: the `#f6821f` accent is identical to Cloudflare brand orange, the "S" monogram, and the name "Stealth Hosting" vs "Stealth" (PUB-06, PUB-16). Cannot be settled with a filter; it needs a name/mark decision.
- **Metadata**: no `theme-color` and no declarative `<link rel="icon">` (PERF-08).
- **Internal jargon leaked**: "waiting for the Node Agent (Phase 3)" (`Usage/Index.tsx:122`), "trigger database" (`Register.tsx:31`).
- **No `DESIGN.md`/written dialect yet** — the de-facto direction is consistent: *dark operational console, ENERGY 1 / RHYTHM 1 / MOTION 1*. Write one line so the next decision is not re-derived from scratch.

---

## 4. What is already right (do not rework)

1. **Zero invented data** — every number comes from a server prop; no "+12%", testimonials, logos, or fictitious trust claims.
2. **Visual discipline** — zero gradient/glow/shadow inside the console (auth only), a single accent, semantic status colors, `shadow-2xl` only on modals.
3. **Status is never color-only** — `StatusBadge` always has text.
4. **Every nav route is real** — 16 admin hrefs match `src/routes/web.rs:133-157`; every auth link resolves.
5. **Empty states name the cause + the step** (even if the styling has 6 variants).
6. **Document structure is correct** — one `h1` per page, a `<main>` landmark, headings with no level jumps.
7. **Calm motion** — hover `transition` only; the terrain respects `prefers-reduced-motion`.
8. **Healthy code splitting** — 40 page chunks, no icon/chart/date/animation library in the entry.
9. **Admin tables** already `overflow-x-auto`; they do not force the page to widen.
10. **The dark theme is justified** — an infrastructure console, not a trend.

---

## 5. Audit limits

- Static: no build, no browser, no screenshots. Mobile findings are inferred from classes; LCP/INP/CLS are **not measured** — do not quote them as field numbers.
- Contrast is computed from Tailwind utility hex against `#08090a`/`#0e0f10`, not pixel sampling.
- R-35 (visual gate) has not been run; it belongs to the fix pass.
- The `antislop-ui` skill: the installer's security reviewer reported **Snyk medium risk (1 issue)**; the skill contents are Markdown + 2 references only, no scripts.

## 6. Suggested execution order

1. **Pass A (1 session, mechanical):** PUB-09, contrast, `lang`, em dash, `cursor-pointer`/hover, field labels, `aria-describedby`, `font-display=swap`.
2. **Pass B (components):** `components/ui.tsx` (Button/Stat/Badge/Empty/Modal/Field + the status map), then migrate Dashboard, Projects, Services, Admin.
3. **Pass C (shells & pages):** mobile nav for both shells, responsive Database/Backup tables, the Error page, null → "Not measured", remove the hardcoded quota.
4. **Pass D (perf & the rest):** remove Welcome + assets + handler, the vendor split, a shared auth card + drop glow/grid/glass, cap the AiChat list.
5. **Owner decision:** identity (name/mark/accent) and `DESIGN.md`.
