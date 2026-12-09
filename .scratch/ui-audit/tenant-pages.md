# Anti-Slop Audit — Tenant & Shared Pages

Summary: 17 tenant pages plus `app.tsx` and `resources/js/welcome/**` already have a consistent visual direction (a single `#f6821f` accent, `bg-white/[0.02]` + `border-white/10` surfaces, `xl/md/full` radii kept cleanly apart), and almost every number on screen comes from real props. The problem is not decorative slop but **shared component execution that was never turned into components**: a shell with no active state and no mobile path, fixed-pixel grid tables that clip on narrow screens, 6 ad-hoc modals with no Escape/`role="dialog"`, and 3 primary-button variants + 3 stat-card variants copy-pasted with drifting class strings. Severity score: **7 high / 11 medium / 7 low**. Mode: read-only audit (`antislop active: after (session override)`, chosen by the "AUDIT ONLY" instruction + report deliverable).

---

## Findings

### Visual & Color

#### TEN-01 — Muted text contrast below WCAG AA
- **Severity**: High
- **Rule**: R-25
- **Location**: `resources/js/pages/Organizations/Index.tsx:68`, `resources/js/pages/AiAgent/Index.tsx:321`, `resources/js/pages/AiAgent/Index.tsx:445`, `resources/js/pages/Dashboard.tsx:76`, `resources/js/pages/Databases/Index.tsx:99`
- **Tell**: `text-zinc-600` and `text-zinc-500` are used for 9.5–12 px text over the `bg-[#08090a]` canvas.
  - `Organizations/Index.tsx:68` → `text-[11.5px] text-zinc-600">Currently in use`
  - `AiAgent/Index.tsx:321` → `truncate text-[10px] text-zinc-600`
  - `AiAgent/Index.tsx:445` → `text-[10px] text-zinc-600`
  - `Dashboard.tsx:76` → `text-[11.5px] tracking-wide text-zinc-500 uppercase`
- **Why**: the contrast ratio is computed from sRGB values (not a lab measurement): `#71717a` (zinc-500) on `#08090a` ≈ **4.1:1**, `#52525b` (zinc-600) ≈ **2.8:1**. 11.5 px text is "normal text", so the threshold is 4.5:1. Quota labels, dates, and Project names become unreadable on a dim screen, and this spreads across almost every page.
- **Fix**: step informative text up one notch: `text-zinc-500` → `text-zinc-400` (≈7.3:1) and `text-zinc-600` → `text-zinc-500` only when the size is ≥ 14 px; for 10 px metadata use `text-zinc-400`. Never use `zinc-600` on `#08090a` at all. Tailwind-only, no new tokens.

#### TEN-02 — Three dark neutrals for one product, plus a foreign red in the progress bar
- **Severity**: Medium
- **Rule**: R-29
- **Location**: `resources/js/components/console-shell.tsx:63`, `resources/js/pages/Invitations/Show.tsx:28`, `resources/js/pages/Settings/Index.tsx:192`, `resources/js/app.tsx:7`
- **Tell**:
  - shell: `min-h-screen bg-[#08090a] text-zinc-100`
  - invitation page: `bg-[#0a0b0d]`
  - every modal: `bg-[#101214]`
  - Inertia progress: `progress: { color: '#F53003' }`
- **Why**: `#08090a`, `#0a0b0d`, `#101214` are three near-blacks the eye cannot tell apart but that differ in value, so "surface color" stops being a decision and becomes copy-paste residue. `#F53003` is Laravel red, not the `#f6821f`/`red-400` family the product uses; the progress bar becomes a fourth color flash.
- **Fix**: one neutral ramp: `bg-[#08090a]` canvas (already the shell), a raised surface `bg-white/[0.02]`, modal `bg-[#0b0c0e]` (or keep `#101214` but move the modal canvas to the same token), and the invitation page uses `bg-[#08090a]`. `app.tsx:7` → `color: '#f6821f'`.

#### TEN-03 — Panel radius drifts on two pages
- **Severity**: Medium
- **Rule**: R-11
- **Location**: `resources/js/pages/AiAgent/Index.tsx:272`, `:283`, `:340`, `:376`, `resources/js/pages/Settings/Index.tsx:249`
- **Tell**: most panels are `rounded-xl` (`Dashboard.tsx:173`, `Domains/Index.tsx:84`, `Backups/Index.tsx:107`), but AiAgent uses `rounded-lg border border-white/10 bg-white/[0.02] p-5` for panels at the same level, and the Quota card uses `rounded-lg border border-white/10 bg-black/20 px-3 py-2.5`.
- **Why**: `rounded-xl` is the "card" language; `rounded-lg` inside the same shell makes the AI Agent page look like it came from another design system. Radius is a hierarchy tool (R-11), not a random variation.
- **Fix**: change the four AiAgent panel `rounded-lg` to `rounded-xl`; the Quota card stays `rounded-lg` because it is nested (inner radius < outer radius) — that is the only exception worth documenting.

#### TEN-04 — The same status represented in four different shapes
- **Severity**: Medium
- **Rule**: R-09, R-13
- **Location**: `resources/js/pages/Dashboard.tsx:318`, `resources/js/pages/Projects/Index.tsx:131`, `resources/js/pages/Services/Show.tsx:136`, `resources/js/pages/Organizations/Index.tsx:56`, `resources/js/pages/Members/Index.tsx:216`
- **Tell**:
  - filled pill + no dot (Project status): `rounded-full px-2 py-0.5 text-[10.5px] font-medium ... bg-emerald-400/10 text-emerald-300`
  - dot only (the same Project status): `size-1.5 rounded-full bg-emerald-400`
  - bordered pill + dot (Service status): `rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[12px]`
  - `rounded` box (Organization Active badge): `rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px]`
  - bordered pill (role): `rounded-full border border-white/10 px-2.5 py-0.5 text-[11.5px]`
- **Why**: the status badges are functional (R-09 passes), but five shapes for the meaning "status/role" force the reader to relearn each page, and `rounded-full` + border + dot in `Services/Show.tsx:136` comes close to the full combination R-09 forbids.
- **Fix**: only two shapes: **dot + label** for machine status (use `size-1.5 rounded-full`), **filled pill without border** for entity status (`rounded-full px-2 py-0.5 text-[11px] font-medium`). Remove the `rounded` variant in `Organizations`/`AiAgent`.

---

### Layout & Components

#### TEN-05 — Shell with no mobile path: 11 links in one row, never wrapping
- **Severity**: High
- **Rule**: R-03
- **Location**: `resources/js/components/console-shell.tsx:65`, `:74`, `:79`
- **Tell**: `mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6` wraps `<nav className="flex items-center gap-1">`, which renders 11 links (`navigation` at `:22-34`) plus the logo, Organization name, email, and a `Log out` button. There is no `flex-wrap`, `overflow-x-auto`, `hidden md:flex`, menu button, `aria-expanded`, or sheet.
- **Why**: below ~1050 px the row of 11 links + identity block exceeds the container width with no mechanism, so the content spills sideways (R-03: horizontal overflow) or squeezes the logo. This shell is on **every** page, so the defect is paid on every navigation.
- **Fix**: `<nav>` → `hidden md:flex`, add a `md:hidden` button with `aria-expanded` + `aria-controls` that opens a `fixed inset-x-0 top-14 ... md:hidden` panel; inside the panel, links become `flex min-h-11 items-center px-4`. The right identity block → `hidden sm:flex`. All utilities, no new CSS.

#### TEN-06 — Fixed-pixel grid tables clip on narrow screens
- **Severity**: High
- **Rule**: R-03
- **Location**: `resources/js/pages/Databases/Index.tsx:83`, `:93`, `resources/js/pages/Backups/Index.tsx:108`, `:123`
- **Tell**:
  - `grid grid-cols-[1fr_140px_130px_170px] gap-3 border-b border-white/10 px-5 py-2.5` (header) and rows with the same string, wrapped in `overflow-hidden rounded-xl` (`:82`).
  - `grid-cols-[1fr_150px_130px_110px_170px_90px]` for Backup.
- **Why**: the fixed columns total 440 px (Database) and 650 px (Backup) before `gap-3` and `px-5`. Because the parent is `overflow-hidden`, the "Storage"/"Created" columns are **cut off with no scroll**, not shrunk. At 375 px the user loses exactly the columns they use to decide (quota, backup time).
- **Fix**: make the rows cards below `md`: `grid grid-cols-1 gap-1 md:grid-cols-[1fr_140px_130px_170px]`, and render the column labels only as `hidden md:grid`; the cell values keep the existing `md:text-right`/`tabular-nums`. The one-line alternative is `overflow-x-auto` on the wrapper + `min-w-[640px]` on the grid, but stacked cards read better for this data.

#### TEN-07 — Six modals with no Escape, no `role="dialog"`, no focus trap
- **Severity**: High
- **Rule**: R-26, R-32
- **Location**: `resources/js/pages/Projects/Index.tsx:144`, `resources/js/pages/Projects/Show.tsx:797`, `resources/js/pages/EnvironmentVariables/Index.tsx:289`, `resources/js/pages/Backups/Index.tsx:190`, `resources/js/pages/Settings/Index.tsx:191`, `resources/js/pages/Services/Show.tsx:472`
- **Tell**: identical markup `fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-16` + `<div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#101214] shadow-2xl">`, with no `role="dialog"`, `aria-modal`, `onKeyDown`, or Escape handler. A grep for `aria-current|role="dialog"|aria-modal|onKeyDown|Escape` in `resources/js` finds only 1 match, in `Admin/AiChat.tsx:821`.
- **Why**: a dialog that can only be closed with a mouse click is a half-finished control (R-26), and keyboard users are trapped in the content behind the overlay with no clear focus indicator (R-32). `Settings/Index.tsx:193-195` does not even have a `✕` button, so the only way out is the `Cancel` button below.
- **Fix**: one shared `Modal` component (see TEN-14) with `role="dialog" aria-modal="true"`, a `useEffect` listening for `keydown` → `Escape` to close, initial focus on the first input, and `focus-visible:ring-2 focus-visible:ring-[#f6821f]/50` on the close button. Add the missing `✕` button to Settings.

#### TEN-08 — `null` rendered as `0` on the Dashboard meters
- **Severity**: High
- **Rule**: R-17, R-38
- **Location**: `resources/js/pages/Dashboard.tsx:240`, `:248`, `:254`, `:260`
- **Tell**: `value={Number((usage.totals.cpu ?? 0).toFixed(2))}`, `value={usage.totals.memoryMb ?? 0}`, `value={usage.totals.volumeMb ?? 0}`, `value={usage.totals.databaseMb ?? 0}`, while the panel is titled "Latest usage from the Node Agent" (`:235`).
- **Why**: `?? 0` turns "not measured" into the claim "0 used of 4 vCPU" — a fake number that looks legitimate, exactly the pattern R-17/R-38 forbids. The Usage page already does this right for the same case (`usage.services ... cpuUsage ?? 'N/A'`, `Usage/Index.tsx:210`), so two pages state different facts about the same data.
- **Fix**: when `null`, render `"Not available"` (replacing the em dash because of R-02) and hide the bar: `{usage.totals.cpu === null ? <p className="text-[11.5px] text-zinc-400">Not measured</p> : <Meter ... />}`. Never use `?? 0` for a measured value.

#### TEN-09 — Quota limits rewritten as literals in the UI
- **Severity**: Medium
- **Rule**: R-31, R-17
- **Location**: `resources/js/pages/Projects/Index.tsx:28`, `:42`, `resources/js/pages/Projects/Show.tsx:238`, `:289`
- **Tell**: `export const projectsPerOrganization = 3;`, `const atLimit = projects.length >= projectsPerOrganization;`, `{services.length} / 2 Services`, `1 / 1 Database`.
- **Why**: `3`, `2`, `1` are backend policy hardcoded in JSX. The Dashboard reads the same numbers from `usage.limits.projectsPerOrganization` (`Dashboard.tsx:148`) and Settings/Usage from `limits`, so when an admin raises the quota the Project page still shows "3 / 3 Projects" and disables the button (`disabled={atLimit}`). That is a wrong number, not just duplication.
- **Fix**: pass `limits` from the handler (the pattern already used on the Usage/Settings pages) or use `projects.length` + `can_create` from the server; delete the three literals. If the prop does not exist yet, show the count without a denominator (`{services.length} Services`) rather than quoting a false limit.

#### TEN-10 — No loading state for page content
- **Severity**: Medium
- **Rule**: R-27
- **Location**: `resources/js/app.tsx:6`, `resources/js/pages/AiAgent/Index.tsx:482`
- **Tell**: the only load indicator is `progress: { color: '#F53003' }`; the only loading text in the whole scope is `Loading diff…` (`AiAgent/Index.tsx:482`).
- **Why**: R-27 asks for three states. Empty and error are partly covered (see TEN-12), but the "loading" state is missing: Inertia swaps the whole page, so tables/lists blink from empty to filled without ever saying what is loading.
- **Fix**: for server-rendered lists, rely on the Inertia visit (no skeleton needed). For panels that load on their own (diff, agent status, logs via `LogStream`), use a skeleton row that mimics the row height: `<div className="h-3 w-40 rounded bg-white/[0.06]" />` + the text `Loading changes…`, not `Loading diff…`, which never names the object.

#### TEN-11 — The fourth stat card repeats the second
- **Severity**: Medium
- **Rule**: R-14, C-3
- **Location**: `resources/js/pages/Dashboard.tsx:151-155`, `:161-169`
- **Tell**: the "Service" card = `value={`${usage.counts.services.used} / ${serviceLimit}`}` with `hint={`${runningServices} running`}`, then the "Running Services" card = `value={String(runningServices)}` with the hint `All Services active` / `A Service is stopped`.
- **Why**: four identical cards, but two of them answer the same question; the "what should I do" hierarchy is lost because every card weighs the same. The "four stat cards" pattern is the default dashboard template; here one cell does not even carry a new number.
- **Fix**: three cards: Project, Service (`x / y`, hint `n running`), Database. Move the "A Service is stopped" status into a status row in the latest Deployment panel, where the user can act on it.

#### TEN-12 — Six empty-state variants for one role
- **Severity**: Medium
- **Rule**: R-27, R-31
- **Location**: `resources/js/pages/Dashboard.tsx:185`, `resources/js/pages/Dashboard.tsx:285`, `resources/js/pages/Projects/Index.tsx:87`, `resources/js/pages/Services/Index.tsx:69`, `resources/js/pages/Domains/Index.tsx:141`, `resources/js/pages/EnvironmentVariables/Index.tsx:112`, `resources/js/pages/Backups/Index.tsx:116`
- **Tell**: `px-5 py-10 text-center` (Dashboard), `px-6 py-12` + `text-[14px]` (Dashboard Project), `px-8 py-16` + `text-[16px]` (Projects), `px-6 py-14` + `text-[15px]` (Services/Domains), `px-6 py-12` with no heading (Env), `<p className="px-5 py-10 ...">` with no card (Backups).
- **Why**: the content is already good (it names the cause + the next step), but six paddings and four title sizes make the empty page feel like six products. The empty state is a new user's first screen, so it is precisely the one that needs one voice.
- **Fix**: one pattern: `rounded-xl border border-white/10 bg-white/[0.02] px-6 py-14 text-center`, `<h2 className="text-[15px] font-medium text-zinc-100">`, `<p className="mx-auto mt-1.5 max-w-md text-[12.5px] text-zinc-500">`, action `mt-5`. Backup/Env keep this pattern inside their existing panel, with `py-10`.

#### TEN-13 — The Database meter uses an invented denominator
- **Severity**: Medium
- **Rule**: R-17
- **Location**: `resources/js/pages/Usage/Index.tsx:138-143`
- **Tell**: `<Card label="Database" value={`${usage.counts.databases}`} used={usage.counts.databases} limit={usage.counts.databases + 1} />`
- **Why**: `+ 1` exists so the bar is never full. That creates a scale never announced to the user: a 50% bar means "3 of 6" while the label just says "3". A chart with no real question (and a number with no source) is the pattern this audit asks to remove.
- **Fix**: use the correct limit `limits.projectsPerOrganization * limits.databasesPerProject` (already used in `Settings/Index.tsx:162`) or drop the `Meter` for the Database card and show the number alone.

#### TEN-14 — Modal, Field, and ModalFooter copied into many files
- **Severity**: Low
- **Rule**: R-31
- **Location**: `resources/js/pages/Projects/Show.tsx:785`, `:795`, `:816`, `resources/js/pages/EnvironmentVariables/Index.tsx:277`, `:287`, `:308`
- **Tell**: `Field`, `Modal`, `ModalFooter` are redefined with nearly identical contents in two files; four other files write the modal markup inline. The differences: `max-w-md` (`Projects/Index.tsx:145`) vs `max-w-lg` (the other five), a `fieldset` label `text-[12px]` in one place and `text-[11.5px]` in another (`Projects/Show.tsx:191`).
- **Why**: this drift is not hypothetical, it has already happened (modal width, labels, close button). As long as the markup is copied, every accessibility fix has to be done 6 times.
- **Fix**: one `resources/js/components/modal.tsx` holding `Modal`/`ModalFooter`/`Field` with the class names used most often today (`max-w-lg`, `bg-[#101214]`, `✕` + `aria-label`). These are class strings in TS, not new CSS.

---

### Typography

#### TEN-15 — No type scale; 15 arbitrary sizes and three `h2` styles
- **Severity**: Medium
- **Rule**: R-06
- **Location**: `resources/js/pages/AiAgent/Index.tsx:317`, `resources/js/pages/Dashboard.tsx:76`, `resources/js/pages/Services/Show.tsx:166`, `resources/js/pages/Domains/Index.tsx:85`, `resources/js/pages/Dashboard.tsx:175`
- **Tell**: the sizes used in this scope: `text-[9.5px]`, `[10px]`, `[10.5px]`, `[11px]`, `[11.5px]`, `[12px]`, `[12.5px]`, `[13px]`, `[13.5px]`, `[14px]`, `[15px]`, `[16px]`, `[20px]`, `[22px]`, `[24px]`. Three `h2` treatments for the same level:
  - `text-[13px] font-semibold tracking-wide text-zinc-300 uppercase` (`Services/Show.tsx:166`, `Settings/Index.tsx:78`, `Usage/Index.tsx:147`)
  - `text-[13px] font-semibold text-zinc-300` (`Domains/Index.tsx:85`, `Members/Index.tsx:67`)
  - `text-[13.5px] font-medium text-zinc-200` (`Dashboard.tsx:175`, `:234`)
- **Why**: 15 half-pixel steps cannot be memorized and make page density change for no reason; `9.5px` in the AiAgent status badge (`rounded border px-1 py-0.5 text-[9.5px]`) is already below a comfortable reading threshold. Uppercase + `tracking-wide` on every section label is also the "eyebrow" pattern R-06 asks to question; it can be defended here because this is a dense dashboard, but it is inconsistent with the pages that use a plain `h2`.
- **Fix**: lock 6 steps: 11 (meta), 12 (label), 13 (body/table), 15 (card title), 20 (stat), 24 (h1). `text-[9.5px]`/`[10px]`/`[10.5px]` → `text-[11px]`; `[13.5px]` → `[13px]` or `[14px]`. Pick **one** `h2` style (suggested: `text-[13px] font-semibold text-zinc-300`, no uppercase) and use it in every section.

---

### Motion

No findings. Every interaction is a hover/focus `transition` only (e.g. `transition hover:bg-white/[0.03]` in `Dashboard.tsx:204`), there is no `animate-*`, `@keyframes`, or motion library in this scope (a grep for `animate-|@keyframes|framer-motion` finds only `Admin/AiChat.tsx`, outside the scope), and the terrain animation respects `prefers-reduced-motion` (`resources/js/welcome/terrain.ts:25`, `:32`). This matches MOTION 1 and R-19.

---

### Performance / Web Vitals

#### TEN-16 — Images without dimensions + a non-existent utility on the Welcome page
- **Severity**: Low
- **Rule**: R-40
- **Location**: `resources/js/pages/Welcome.tsx:19-24`, `:28`, `resources/css/app.css:9-14`
- **Tell**: `<img src={laravel} alt="Laravel" title={...} className="h-6 w-auto opacity-65" />` with no `width`/`height`, and a link using `font-medium text-zinc-450 underline ...`.
- **Why**: `h-6 w-auto` only knows the width after the SVG downloads, so the footer layout shifts a little (R-40 asks for intrinsic dimensions). `text-zinc-450` **does not exist** in the Tailwind v4 scale and is not defined in `@theme` (`app.css` only sets `--font-sans`/`--font-serif`), so the class is never generated and the link color falls back to the parent's `text-[#706f6c]` instead of the intended gray.
- **Fix**: `<img width={96} height={24} ...>` (or `className="h-6 w-auto"` + the SVG's intrinsic `width`/`height`), and `text-zinc-450` → `text-zinc-500`. Note: the `welcome::show` handler exists in `src/http/handlers/welcome.rs` but is not called from `src/routes/`, so this page is probably unreachable; if it really is archival, delete the file.

#### TEN-17 — A third-party font stylesheet blocks rendering in `<head>`
- **Severity**: Low
- **Rule**: R-40, WEB-BASELINE
- **Location**: `resources/views/app.html:6-7`
- **Tell**: `<link rel="preconnect" href="https://fonts.bunny.net">` then `<link rel="stylesheet" href="https://fonts.bunny.net/css?family=instrument-sans:...">` with no `media="print" onload` or preload, and no SRI.
- **Why**: an external font requested as a render-blocking stylesheet delays the first paint on a slow network, and a CDN resource without SRI is a baseline not yet met. This is not a visual finding, but the cost is paid on every page.
- **Fix**: `rel="preload" as="style"` + `onload="this.rel='stylesheet'"` (or self-host the woff2 files since there are only two families), and add the `font-display` that Bunny's CSS guarantees (`&display=swap`).

---

### Copy / Content

#### TEN-18 — Em dash in UI text
- **Severity**: High
- **Rule**: R-02
- **Location**: `resources/js/pages/Dashboard.tsx:69`, `resources/js/pages/Deployments/Show.tsx:52`, `:63`, `:191`, `:194`, `resources/js/pages/Backups/Index.tsx:58`, `resources/js/pages/Domains/Index.tsx:246`, `resources/js/pages/Services/Show.tsx:181`, `resources/js/pages/Usage/Index.tsx:210`, `:211`, `:239`, `resources/js/pages/AiAgent/Index.tsx:80`
- **Tell**: `if (!value) return '—';` (`Dashboard.tsx:69`, `Backups/Index.tsx:58`, `Deployments/Show.tsx:52`), `{service.healthPath ?? '—'}` (`Services/Show.tsx:181`), `CPU {service.cpuUsage ?? '—'}/{service.cpuLimit}` (`Usage/Index.tsx:210`), `{value ?? '—'}` (`Domains/Index.tsx:246`), `deployment.commitSha ?? '—'` (`Deployments/Show.tsx:191`).
- **Why**: R-02 forbids the em dash character in agent-written text, with no exception for data placeholders. Eleven occurrences mean this character is the default decision, not an accident.
- **Fix**: give it a meaning-stating text: `'None yet'` for an empty time, `'Not set'` for `healthPath`, `'N/A'`/`'-'` for table cells. For `Usage`, prefer `Not measured` (and see TEN-08).

#### TEN-19 — A document `lang` that does not match the UI language
- **Severity**: Medium
- **Rule**: R-39
- **Location**: `resources/views/app.html:2`
- **Tell**: the document declared `lang="en"` while every title, label, and error message was Indonesian (`"Ringkasan"`, `"Belum ada Project"`, `"Batas Project tercapai"`).
- **Why**: a screen reader pronounces Indonesian text with English phonetics, and translation engines offer the wrong language. This is one attribute that decides the accessibility of the whole document.
- **Fix**: set `lang` to the language the UI is actually written in — Indonesian at the time of the audit, English after the translation pass — in `app.html:2` (and the same `lang` on the invitation/Auth pages if they render separately).

#### TEN-20 — English status labels mixed into Indonesian sentences
- **Severity**: Medium
- **Rule**: R-16
- **Location**: `resources/js/pages/Dashboard.tsx:61-62`, `resources/js/pages/Services/Show.tsx:74-81`, `resources/js/pages/Deployments/Show.tsx:33-40`
- **Tell**: `building: 'Building'`, `deploying: 'Deploying'` (Dashboard) vs `building: 'Build'`, `deploying: 'Deploy'`, `running: 'Live'` (Deployments) vs `running: 'Berjalan'` in the same `statusLabel` map (`Services/Show.tsx:65-72`). One page uses two terms for the same status.
- **Why**: the rest of the UI was consistent Indonesian ("Menunggu", "Berjalan", "Gagal"), so English terms in the middle of a status table read as scaffold residue, and "Building"/"Build"/"Deploying"/"Deploy"/"Live" is five terms for two states.
- **Fix**: one shared map with one label per state (`queued`, `building`, `deploying`, `running`, `failed`, `cancelled`). After the translation pass the map is English; the point stands that it must be a single map, and the four copies are gone.

#### TEN-21 — Search input with no label, submit button inside a `<label>`, "tables" with no table semantics
- **Severity**: High
- **Rule**: R-39
- **Location**: `resources/js/pages/Projects/Index.tsx:76-82`, `resources/js/pages/Services/Show.tsx:209-224`, `resources/js/pages/Databases/Index.tsx:83-115`, `resources/js/pages/Backups/Index.tsx:108-155`
- **Tell**:
  - `<input type="search" value={search} ... placeholder="Search Projects" className="h-[34px] w-[240px] ..." />` with no `<label>` or `aria-label`.
  - `<label className="flex items-center gap-2.5 ...">` wrapping the checkbox **and** `<button type="submit">Save</button>` inside it.
  - The Database/Backup lists are `div`s with a `grid` and `span` headers, with no `<table>`/`<th scope>`.
- **Why**: R-39 asks every field to have a visible label and every control to have an accessible name; a placeholder disappears when typing and is not read as a label. A button inside a label is a nested interactive element (invalid HTML, and clicking the label toggles the checkbox). A `div` grid gives no header-to-cell relationship, so a screen reader reads numbers with no column context.
- **Fix**: wrap the search with `<label className="sr-only" htmlFor="project-search">Search Projects</label>` + an `id`, or a visible label above the input. Move the `Save` button outside the `<label>` (`<div className="flex items-center gap-2.5"><label ...>...</label><button ...>`). For those two lists use `<table className="w-full">` with `<thead>`/`<th scope="col">` and `<tbody>`, moving the grid utilities to `tr`/`td` if needed; failing that, at least set consistent `role="table"`/`role="row"`/`role="cell"`.

#### TEN-22 — Internal roadmap jargon leaked into a page description
- **Severity**: Low
- **Rule**: R-16, C-5
- **Location**: `resources/js/pages/Usage/Index.tsx:122`
- **Tell**: `'Counted directly from the database; CPU/RAM numbers wait for the Node Agent (Phase 3)'`
- **Why**: "Phase 3" is an internal plan marker, not information the user can act on. It invites "when is phase 3?" and makes the product read as unfinished, while the only message needed is "CPU/RAM numbers are not available yet".
- **Fix**: `'Counted directly from the database. CPU/RAM numbers are not available yet.'` Readiness may appear as a small `Not measured` label next to the meter, not as a phase number.

#### TEN-23 — AiAgent controls with no accessible name and no tab semantics
- **Severity**: Low
- **Rule**: R-39, R-32
- **Location**: `resources/js/pages/AiAgent/Index.tsx:326-333`, `:392-414`
- **Tell**: the delete-session button `<button ... className="text-[11px] text-zinc-600 transition hover:text-red-400" title="Delete session">×</button>` (only `title`), and the two `Chat`/`Changes` buttons with a conditional active style `tab === 'chat' ? 'bg-white/10 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'` but no `role="tab"`/`aria-selected`.
- **Why**: an 11 px `×` icon with no `aria-label` is hard for a screen reader to find and easy to mis-click; a tab pair without `aria-selected` does not announce which panel is active. The active state is also color-only (R-39: not color alone).
- **Fix**: `aria-label="Delete session"` (and `aria-hidden` on the `×`), a target size of at least `p-1.5`; for the tabs: `role="tablist"` on the container, `role="tab" aria-selected={tab === 'chat'}` on the buttons, and a shape marker `border-b-2 border-[#f6821f]` so the active state does not depend on color alone.

#### TEN-24 — Tenant focus indicators are weaker than the Auth pages
- **Severity**: Low
- **Rule**: R-32
- **Location**: `resources/js/pages/Projects/Show.tsx:783`, `resources/js/pages/Domains/Index.tsx:53`, `resources/js/pages/EnvironmentVariables/Index.tsx:275`, `resources/js/pages/Auth/Login.tsx:54`
- **Tell**: tenant: `outline-none transition focus:border-[#f6821f]`; Auth: `outline-none ... focus:border-[#f6821f]/70 focus:ring-4 focus:ring-[#f6821f]/10`.
- **Why**: `outline-none` with only a 1 px border color change instead of a focus ring is nearly invisible on a dim screen and for keyboard-only use. The Auth pages already have the right pattern, so this is a consistency regression, not a design gap.
- **Fix**: match Auth: `focus:border-[#f6821f]/70 focus:ring-2 focus:ring-[#f6821f]/15` in the shared `inputClass` (TEN-14).

#### TEN-25 — The Backup table header has 5 labels for 6 columns
- **Severity**: Low
- **Rule**: R-31
- **Location**: `resources/js/pages/Backups/Index.tsx:108-114`
- **Tell**: `grid-cols-[1fr_150px_130px_110px_170px_90px]` with five `span`s: Target, Project, Status, Size, Created; the 90 px column (the `Restore` button, `:144-152`) has no title.
- **Why**: an action column with no header makes the rows look shifted relative to the header, and the reader assumes "Created" sits above the buttons. A small detail that makes a dense table feel unmaintained.
- **Fix**: add `<span className="text-right">Action</span>` as the sixth child (and `justify-self-end` on the button), or drop the 90 px column and put `Restore` inside the "Created" cell as a second line.

---

## Cross-Page Inconsistencies

| Element | Variant A | Variant B | Variant C |
|---|---|---|---|
| Primary button | `min-h-[34px] ... px-3.5 py-2 text-[13px] ... hover:bg-[#f9a45c]` — `Dashboard.tsx:137`, `Projects/Index.tsx:65` | `rounded-md bg-[#f6821f] px-3.5 py-1.5 text-[12.5px] ... text-[#07130d]` — `Projects/Show.tsx:163`, `EnvironmentVariables/Index.tsx:81`, `Members/Index.tsx:108` | `... px-3 py-1.5 text-[12px] font-medium text-black hover:bg-[#ff9a45]` — `Services/Show.tsx:246`; `h-[32px] w-full ... text-[12px]` — `AiAgent/Index.tsx:369`; `bg-amber-500` — `Backups/Index.tsx:239` |
| Secondary button | `border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 ... hover:text-white` — `Services/Show.tsx:557`, `Domains/Index.tsx:183`, `Deployments/Show.tsx:133` | `px-3 py-1.5 text-[12px] text-zinc-400 ... hover:text-zinc-200` — `Projects/Show.tsx:388` | `px-2.5 py-1 text-[11.5px] text-zinc-400` — `Projects/Show.tsx:513`, `EnvironmentVariables/Index.tsx:132`, `Members/Index.tsx:141` |
| Panel surface | `rounded-xl border border-white/10 bg-white/[0.02]` — `Dashboard.tsx:173`, `Backups/Index.tsx:107`, `Domains/Index.tsx:84` | `rounded-lg border border-white/10 bg-white/[0.02]` — `AiAgent/Index.tsx:272`, `:283`, `:340`, `:376` | `rounded-lg border border-white/10 bg-black/20 px-3 py-2.5` — `Settings/Index.tsx:249`; `rounded-md ... bg-black/20` — `Services/Show.tsx:394` |
| Stat card | `px-4 py-3.5`, value `text-[22px]`, label `text-[11.5px] tracking-wide ... uppercase` — `Dashboard.tsx:75-77` | `p-4`, value `text-[20px]`, uppercase label, + meter — `Usage/Index.tsx:255-257` | `px-4 py-3`, value `text-[20px]`, label without uppercase — `Backups/Index.tsx:256-258` |
| Progress meter | `h-1.5 ... bg-white/[0.06]`, thresholds 90/70 — `Dashboard.tsx:85`, `:95` | `h-1.5 ... bg-white/[0.06]`, thresholds 100/75 — `Usage/Index.tsx:81-83` | `h-1 ... bg-white/10`, always `bg-[#f6821f]` — `Settings/Index.tsx:256-257` |
| Status map | `building: 'Building'`, `queued: 'Queued'`, dot `bg-zinc-400` — `Dashboard.tsx:59-66` | `building: 'Build'`, `running: 'Live'`, queued dot `bg-zinc-500` — `Deployments/Show.tsx:33-49` | a second map in the same file — `Services/Show.tsx:65-81`; other copies `Services/Index.tsx:27-43`, `Projects/Show.tsx:81-97` |
| Empty state | `px-5 py-10 text-center` — `Dashboard.tsx:185` | `px-8 py-16` + `text-[16px]` — `Projects/Index.tsx:87` | `px-6 py-14` + `text-[15px]` — `Services/Index.tsx:69`, `Domains/Index.tsx:141`; `px-6 py-12` with no heading — `EnvironmentVariables/Index.tsx:112`; `<p>` only — `Backups/Index.tsx:116` |
| `h2` section title | `text-[13px] font-semibold tracking-wide text-zinc-300 uppercase` — `Services/Show.tsx:166`, `Settings/Index.tsx:78`, `Usage/Index.tsx:147` | `text-[13px] font-semibold text-zinc-300` — `Domains/Index.tsx:85`, `Members/Index.tsx:67` | `text-[13.5px] font-medium text-zinc-200` — `Dashboard.tsx:175`, `:234`, `:271` |
| Breadcrumb | `mb-4 ... text-[12px] text-zinc-500` — `Projects/Show.tsx:171` | `mb-5 ...` — `Services/Show.tsx:152` | `mb-5 ...` — `Deployments/Show.tsx:164`; `mb-4 ...` — `EnvironmentVariables/Index.tsx:88` (four copies) |
| Input | `inputClass` `h-[36px] ... px-2.5` — `Projects/Show.tsx:782`, `Domains/Index.tsx:52`, `EnvironmentVariables/Index.tsx:274` | `h-[36px] ... px-3` — `Settings/Index.tsx:24` | create-modal `h-[38px]` — `Projects/Index.tsx:176`; `h-[34px]` — `AiAgent/Index.tsx:48`, `Projects/Show.tsx:197`; `h-[30px]` — `Members/Index.tsx:200` |
| Modal | `max-w-md`, a `✕` button — `Projects/Index.tsx:145-155` | `max-w-lg`, a `✕` button — `Projects/Show.tsx:798`, `Backups/Index.tsx:191` | `max-w-lg`, **no** `✕` button — `Settings/Index.tsx:192-195` |
| Status badge | filled pill + no border — `Dashboard.tsx:318` | dot 1.5 — `Databases/Index.tsx:106`; dot 2 — `Services/Index.tsx:90` | bordered pill + dot — `Services/Show.tsx:136`; `rounded` box — `Organizations/Index.tsx:56`; bordered pill — `Members/Index.tsx:216` |

---

## Fix Priority

1. **TEN-05 + TEN-07 (shell + Escape)** — redesign `console-shell` (mobile nav, `aria-current`) and one shared `Modal`. Highest impact because it touches every page; medium effort, one file each.
2. **TEN-21 (form/table semantics)** — search label, button out of the `<label>`, `<table>` for Database/Backup. Hard Gate R-39, small effort.
3. **TEN-06 (clipped tables)** — stacked cards below `md` for Database/Backup. One class per row.
4. **TEN-01 (contrast)** — `zinc-600`/`zinc-500` → `zinc-400` on text < 14 px. Mechanical sweep, no layout risk.
5. **TEN-18 (em dash)** — 11 placeholders replaced with honest text. Mechanical sweep.
6. **TEN-08 (null → 0)** — Dashboard meters say "Not measured" instead of 0.
7. **TEN-09 + TEN-13 (quota numbers)** — drop the `3`/`2`/`1` literals and `databases + 1`; numbers come from the server.
8. **Button + card inconsistencies** — unify primary/secondary buttons and `Stat` (TEN-04, TEN-11, the consistency table). Removes most of the remaining drift.
9. **TEN-20 + TEN-19 (language)** — one status map, and a `lang` attribute that matches the UI.
10. **TEN-15 (type scale)** — lock 6 steps and one `h2` style.

---

## What is already right

1. **One accent, used only for the primary action** — `bg-[#f6821f]` appears only on action buttons, meter indicators, and external links (`Dashboard.tsx:137`, `Dashboard.tsx:85`, `Services/Show.tsx:191`); the `red-500` family is reserved for destructive actions (`Projects/Show.tsx:548`, `Services/Show.tsx:455`). No gradients, glow, or orbs anywhere in the scope.
2. **A consistent surface and elevation system** — `rounded-xl border border-white/10 bg-white/[0.02]` panels on 10+ pages, `shadow-2xl` only on modals (`Projects/Show.tsx:798`, `Backups/Index.tsx:191`), so the shadow really does mark elevation (R-12 passes).
3. **Numbers come from real data, with no invented deltas** — Dashboard cards use `usage.counts.*` and `usage.totals.*`; the Backup count is computed from rows (`Backups/Index.tsx:93-98`); there is no "10K+ users" or fictitious "+12%" trend (R-17/R-18/C-5 pass).
4. **Empty states name the cause and the next step** — `Dashboard.tsx:186-189` ("No Deployment yet ... Create a Service then run the first deploy"), `Services/Index.tsx:70-73`, `Databases/Index.tsx:67-73`. Not "No data available".
5. **Document and heading structure is correct** — one `<h1>` per page in `console-shell.tsx:120`, `<main>` as the landmark (`:117`), `h2` for sections and `h3` for cards with no level jumps.
6. **Motion is calm and respects the user's preference** — hover `transition` only; the terrain uses `reducedMotion ? 0 : time.time` (`welcome/terrain.ts:25`, `:32`); no infinite loops.

---

## Notes

- **The dialect was never stated (R-31/Block 3).** There is no `DESIGN.md` for the tenant console and no dialect note. The honest reading for this product: *dense ops console for infrastructure operators, dark-first, dial ENERGY 1 / RHYTHM 1 / MOTION 1*. Recommendation: write that line in `DESIGN.md` (or a comment in `console-shell.tsx`) so density and uniformity are decisions, not defaults.
- **Dark default is justified (R-21).** This is an infrastructure console with logs, diffs, and container status; there is no theme toggle so R-34 does not apply. Still worth noting that `Invitations/Show.tsx:28` and `AbuseReport.tsx:14` used near-blacks different from the shell (TEN-02).
- **Per-Domain cards are justified (R-14).** `Domains/Index.tsx:149-233` uses `space-y-4` cards, not table rows, because each item carries a three-row DNS table. The shape variation here reflects the content, not a template.
- **The AiAgent transcript is not a "fake terminal" (R-06).** The `pre` blocks in `AiAgent/Index.tsx:449` and `:490` contain real events and diffs from the runtime, not prompt cosmetics.
- **The `div`-grid tables are one consistently applied pattern** (`Databases`, `Backups`), so this is a component decision, not an accident; the problem is semantics (TEN-21) and responsiveness (TEN-06), not aesthetics.
- **`Admin/*` is out of scope.** Em dashes and `animate-pulse` also exist in `Admin/AiChat.tsx:254`, `Admin/AbuseReports.tsx:158`, `admin-shell.tsx:32`; those findings are not counted here because the admin pages have their own audit.
- **No findings for** excessive glassmorphism (only the header `backdrop-blur`, `console-shell.tsx:64`), bento grids, fake terminals, testimonials, FAQ, pricing, or generic illustration. Those patterns genuinely do not exist on the tenant pages.
