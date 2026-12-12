# Anti-Slop Audit — Admin Pages

A static audit (not a browser run) of the 16 `resources/js/pages/Admin/**` pages, the 5 `resources/js/components/**` files, `resources/css/app.css`, and the shell `resources/js/app.tsx`. Contrast ratios are computed from Tailwind utility hex values (zinc-500 `#71717a`, zinc-600 `#52525b` over `#08090a` and `#0e0f10`), not browser pixel sampling; mobile layout claims come from class inspection, not screenshots. **Score: 8 High / 7 Medium / 4 Low (19 findings).** Two systemic themes dominate: (1) 10–13px secondary text using `text-zinc-500`/`text-zinc-600` that fails WCAG AA (3.97–4.12:1 and 2.48–2.58:1), and (2) an almost empty control accessibility layer: no `aria-*` at all across 21 files, no `cursor-pointer`, no labels for 6 fields, and primary buttons with no hover state. Beyond that the admin shell is structurally correct (every nav route is real, no invented data, no gradient/glow/shadow).

## Findings

### Visual & Color

#### ADM-01 — Secondary text fails WCAG AA contrast (systemic)
- **Severity:** High
- **Rule compliance:** R-25
- **Location:** `resources/js/components/admin-ui.tsx:64`, `:42`; `resources/js/components/admin-shell.tsx:79`, `:126`; `resources/js/pages/Admin/Traces.tsx:27`; `resources/js/pages/Admin/AiChat.tsx:609`, `:691`; `resources/js/pages/Admin/Logs.tsx:34`; `resources/js/pages/Admin/AbuseReports.tsx:104`
- **Tell:** 49 uses of `text-zinc-500` and 13 uses of `text-zinc-600` at 10–13px. Literal examples: `text-[10.5px] font-medium tracking-wide text-zinc-500 uppercase` (Th), `text-[13px] text-zinc-500` (page description), `text-[10px] text-zinc-600` (conversation timestamp), `placeholder:text-zinc-600` (search input), `cursor-pointer text-[11px] text-zinc-600` (the "Detail" summary).
- **Why:** zinc-500 = 4.12:1 on the page and 3.97:1 on cards; zinc-600 = 2.58:1 and 2.48:1. The normal-text threshold is 4.5:1. This is not "faint gray that is still readable": table headers, timestamps, and user emails are operational information read continuously.
- **Fix:** raise secondary text to `text-zinc-400` (7.78:1 on the page, 7.49:1 on cards), placeholders to `placeholder:text-zinc-400`. Keep `text-zinc-500` only for non-text icons/lines, and `text-zinc-600` only for disabled elements. No font-size change needed.

#### ADM-02 — `backdrop-blur` on a 95% opaque header (no visible effect, still paying compositing cost)
- **Severity:** Medium
- **Rule compliance:** R-10, R-31
- **Location:** `resources/js/components/admin-shell.tsx:62`; `resources/js/components/console-shell.tsx:64`
- **Tell:** `sticky top-0 z-30 border-b border-white/10 bg-[#08090a]/95 backdrop-blur`
- **Why:** the background is only 5% transparent and the same color as the page, so the visible blur is nearly zero, while `backdrop-filter` forces a compositing layer on a header that is sticky on every page. The technique is used with no purpose that can be written in one line.
- **Fix:** remove `backdrop-blur` (keep `bg-[#08090a]/95`), or if a glass effect is wanted, lower it to `bg-[#08090a]/80` so the blur has a reason. Tailwind-only, one class per shell.

#### ADM-03 — The orange accent spreads until it stops marking an action
- **Severity:** Low
- **Rule compliance:** R-29 (core: one deliberate accent)
- **Location:** `resources/js/pages/Admin/AiChat.tsx:783` (`bg-[#f6821f]/15` user message bubble), `:227` (budget progress), `resources/js/pages/Admin/Traces.tsx:28` (`text-[#f9a45c]` service name), `resources/js/pages/Admin/Users.tsx:43` (`bg-[#f6821f]/10 ... text-[#f9a45c]` role badge), `resources/js/components/admin-shell.tsx:115` (the "My dashboard" link hover), `resources/js/pages/Admin/AbuseReports.tsx:67` (focus border)
- **Why:** orange is used on buttons, badges, chat bubbles, progress bars, focus borders, link hovers, and log text. Once it appears on every surface, orange no longer points at "this is the primary action". The palette itself is healthy (neutrals + 1 accent + semantic status colors), so this is about discipline of use, not color.
- **Fix:** limit `#f6821f` to primary buttons, focus, and the brand mark. The user message bubble can be `bg-white/[0.06]`, the service name in Traces `text-zinc-300`, the role badge `bg-white/5 text-zinc-300`, the link hover `hover:text-zinc-100`.

### Layout & Components

#### ADM-04 — Admin nav: 16 flat links, an active marker that is only a tint, and it eats the screen on phones
- **Severity:** High
- **Rule compliance:** R-03; antislop-ui "Scaffold Sidebar" (R-24, R-39)
- **Location:** `resources/js/components/admin-shell.tsx:11-28`, `:95-119` (active at `:103-107`)
- **Tell:** `flex max-w-6xl flex-wrap items-center gap-1 px-6 pb-2` holding 16 `rounded-md px-2.5 py-1.5 text-[12.5px]` links; the active state is only `bg-white/[0.06] text-zinc-100`, inactive `text-zinc-500 hover:bg-white/5`. No groups, no mobile trigger, no `aria-current`.
- **Why:** at 375px those 16 items become 3–4 rows inside the sticky header (≈160px permanently), and each target is only ~31px (12.5px text + `py-1.5`), below 44px. The active-page marker is only a dark tint difference, lost on a dim screen and unreadable to a screen reader.
- **Fix:** group them with small labels (`text-[10.5px] uppercase tracking-wide text-zinc-500`) into Overview / Operations / Security / System; show the row at `md` and up, and below `md` replace it with a `<details>` in the header: `<summary className="... md:hidden">Menu</summary>` + a `grid gap-1 p-2` panel. Give it `aria-current={active ? 'page' : undefined}` and a shape marker, not color alone: `aria-current` + `font-medium` + `border-l-2 border-[#f6821f] pl-2` (the left line here marks a real state, not decoration). Target: `min-h-11 md:min-h-0` and `px-2.5`.

#### ADM-05 — Console nav: 11 links in an `h-14` row with no wrap, horizontal overflow on phones
- **Severity:** High
- **Rule compliance:** R-03
- **Location:** `resources/js/components/console-shell.tsx:64-92` (nav `:74`), `:79`
- **Tell:** `mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6` + `nav className="flex items-center gap-1"` with 11 `px-2.5 py-1.5 text-[12.5px]` links; no `flex-wrap`, `overflow-x-auto`, `hidden md:flex`, or mobile menu. The only responsive part is the organization block `hidden ... sm:block`.
- **Why:** the 11 links total ≈ 750–800px plus the logo (~120px) and the right block. Below ~900px the header content exceeds the viewport; because no container clips it, the page shifts horizontally too (Hard Gate R-03). This is the tenant shell, so the defect is paid on every navigation by an ordinary user.
- **Fix:** `hidden md:flex` on the `<nav>` and provide the same mobile trigger as ADM-04 (`<details>` + panel `absolute inset-x-0 top-14 grid gap-1 border-b border-white/10 bg-[#08090a] p-3`). Minimal stopgap: `overflow-x-auto` on the nav with `-mx-6 px-6` so the header can be scrolled without moving the page, but the trigger is still needed for R-26.

#### ADM-06 — Fields and selects with no labels (placeholder-only)
- **Severity:** High
- **Rule compliance:** R-39
- **Location:** `resources/js/pages/Admin/AiChat.tsx:723-746` (4 inputs), `:628-640` (model select); `resources/js/pages/Admin/AbuseReports.tsx:99-105` (search input), `:64-73` (status select); `resources/js/pages/Admin/Incidents.tsx:106-115` (row status select)
- **Tell:** `placeholder="Provider name"`, `placeholder="https://api.example.com/v1"`, `placeholder="API key (write-only)"`, `placeholder="Default model (optional)"`, `placeholder="Organization name, slug, Service, or hostname"`; the status selects only have `<option>`s with no label element. Not one file uses `aria-label`/`aria-labelledby` (0 results for a grep of `aria-`).
- **Why:** a placeholder disappears when typing and is not an accessible name; the status select in the Abuse/Incidents list has no name at all, so a screen reader announces "combobox" with no context. R-39 requires a visible label for every field.
- **Fix:** use the pattern already present on this page itself, `resources/js/pages/Admin/Incidents.tsx:29-40`: `<label className="block"><span className="mb-1 block text-[11.5px] text-zinc-400">Title</span><input .../></label>`. For the per-row selects give a short visible label in the same cell (`<span className="sr-only">Report status</span>` if space is short, but prefer a visible `text-[10.5px] text-zinc-500` label).

#### ADM-07 — The Dashboard is a wall of 8 stat cards, not a triage screen
- **Severity:** Medium
- **Rule compliance:** R-14, C-3
- **Location:** `resources/js/pages/Admin/Dashboard.tsx:38-47`, `:51-59`
- **Tell:** `<section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">` holding 8 identical `<Stat>`s (User, Organization, Project, Service, Database, Bucket, Deployment, Backup), then 4 equally sized Job status boxes.
- **Why:** this screen's job is "what is broken right now". The things that answer it (failed Jobs, unhealthy Nodes, failed Deployments) are scattered across other pages and have no ranking; 8 totals with no comparison change no decision. Eight identical cards also erase the hierarchy: a failure and a Bucket count look equally important.
- **Fix:** make three triage numbers the focus, using props that already exist: failed Jobs (`jobs.failed`), unhealthy Nodes (`nodes.filter(n => n.status !== 'healthy').length`), failed Deployments (`recent_deployments.filter(d => d.status === 'failed').length`) in one `grid gap-3 sm:grid-cols-3` row with `text-[28px]` numbers and status labels; move the 8 totals into a `<details>` "Platform overview" holding a two-column `<Table>`. No invented deltas, no new charts.

#### ADM-08 — A generic `Empty`: 18 empty states with no cause and no next step
- **Severity:** Medium
- **Rule compliance:** R-27 + antislop-ui "Placeholder Empty and Loading States"
- **Location:** `resources/js/components/admin-ui.tsx:41-43`; used in `resources/js/pages/Admin/Dashboard.tsx:73`, `:100`, `Runs.tsx` via `admin-jobs.tsx:16`, `Users.tsx:23`, `Workers.tsx` via `admin-jobs.tsx:16`
- **Tell:** `<p className="px-4 py-6 text-center text-[12.5px] text-zinc-500">{children}</p>` containing `No Nodes yet.`, `No Deployments yet.`, `No Jobs yet.`, `No Users yet.`
- **Why:** the state exists (basic R-27 passes), but "No X yet" does not say whether that is normal (a fresh install), the result of a filter, or the result of a failure. The user does not know what to do. The Abuse page already proves a better pattern exists in this codebase (`AbuseReports.tsx:115-118`).
- **Fix:** add two optional props to `Empty`: `hint` and `action`, rendered as `<p className="mt-1 text-[11.5px] text-zinc-500">` and `<Link className="mt-2 inline-block text-[11.5px] text-[#f9a45c]">`. Example content: "No Jobs yet. Run a Deployment and Jobs will appear here." for Dashboard/Workers, "No Users yet. Users appear after the first sign-up." for Users.

#### ADM-09 — The AiChat conversation list grows without bound and pushes the chat panel down
- **Severity:** Medium
- **Rule compliance:** C-4 (resilience)
- **Location:** `resources/js/pages/Admin/AiChat.tsx:575-623` (list at `:590`)
- **Tell:** `<aside className="space-y-3">` holding `<div className="rounded-lg border border-white/10 bg-white/[0.02] p-2">` then `conversations.map(...)` with no `max-h`/`overflow-y`.
- **Why:** every conversation adds to the aside height, the page grows, and the `min-h-[600px]` panel is pushed down. After a few dozen conversations the "New conversation" control and the transcript are no longer visible together; on a phone the cost is higher because the columns stack.
- **Fix:** `max-h-[280px] overflow-y-auto` (and `lg:max-h-[calc(100vh-16rem)]`) on the list container, plus `shrink-0` on the "New conversation" button and `ContextMeter`. The scroll area must stay keyboard-reachable: container `tabIndex={0}` with `focus-visible:outline-2 focus-visible:outline-offset-2`.

#### ADM-10 — The 13px archive "×" button has no padding and no accessible name
- **Severity:** High
- **Rule compliance:** R-03, R-39
- **Location:** `resources/js/pages/Admin/AiChat.tsx:613-620`
- **Tell:** `<button type="button" title="Archive" ... className="text-[13px] text-zinc-600 transition hover:text-red-400">×</button>`
- **Why:** the touch target is ~13px, it sits flush against the conversation button next to it, and the action is destructive (archive). `title` is not a name screen readers rely on and does not appear on touch. The default `text-zinc-600` color (2.58:1) makes the button nearly invisible.
- **Fix:** `<button type="button" aria-label="Archive conversation" className="flex size-8 shrink-0 items-center justify-center rounded-md text-zinc-400 transition hover:bg-red-500/10 hover:text-red-300 md:size-7"><span aria-hidden="true">×</span></button>`; make the conversation row a full `button` (not a `div` with hover) so the hover affordance matches the click area.

#### ADM-11 — No `cursor-pointer` on any control
- **Severity:** High
- **Rule compliance:** R-39
- **Location:** `resources/css/app.css:1-14` (no `@layer base`); every button string, e.g. `resources/js/components/admin-shell.tsx:86`, `resources/js/pages/Admin/AiChat.tsx:581`, `resources/js/pages/Admin/AbuseReports.tsx:77`
- **Tell:** `app.css` only contains `@import`, `@source`, and `@theme`; there is no `cursor: pointer`/`not-allowed` rule. Buttons use `rounded-md border border-white/10 px-2.5 py-1.5 ...` with no `cursor-pointer`.
- **Why:** a `<button>` defaults to `cursor: default`, so every submit button ("Save", "Create", "Send", "Try again") shows an arrow on hover, while links show a hand. One UI gives two different signals for the same thing.
- **Fix:** because the repo convention forbids new CSS classes, add the utility to the button string: `cursor-pointer disabled:cursor-not-allowed`. The cheapest approach: export one string from TS (allowed by AGENTS.md), e.g. `export const btn = 'cursor-pointer disabled:cursor-not-allowed rounded-md border border-white/10 px-2 py-1 text-[11px] ...'` in `components/admin-ui.tsx`, then use it on every button.

#### ADM-12 — Primary buttons with no hover/active state
- **Severity:** High
- **Rule compliance:** R-39
- **Location:** `resources/js/pages/Admin/AiChat.tsx:581`, `:761`, `:834`; `resources/js/pages/Admin/Incidents.tsx:68`
- **Tell:** `rounded-md bg-[#f6821f] text-[12.5px] font-medium text-[#07130d] disabled:opacity-50` (no `hover:`/`active:`); compare the secondary buttons that have `transition hover:border-white/20 hover:text-white`.
- **Why:** the most important button on the screen is the very one that does not react on hover/press. The disabled state exists, hover and active do not, so the primary action's affordance is weaker than a secondary button's.
- **Fix:** `bg-[#f6821f] text-[#07130d] transition hover:bg-[#ff9a3c] active:bg-[#e0741a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f6821f] disabled:cursor-not-allowed disabled:opacity-50`. The `#07130d` text on orange keeps a 7.34:1 contrast.

#### ADM-13 — Ad-hoc control height scale (26/30/34/40px) within one form row
- **Severity:** Low
- **Rule compliance:** R-11 (system consistency)
- **Location:** `resources/js/pages/Admin/AbuseReports.tsx:67` vs `:104` vs `:77`; `resources/js/pages/Admin/Incidents.tsx:17` vs `:109`; `resources/js/pages/Admin/AiChat.tsx:115` vs `:834`
- **Tell:** `h-[30px]` (row select), `h-[34px]` (search/form input), `h-[40px]` (composer), the save button `px-2 py-1` (≈26px). Three different horizontal padding values (`px-1.5`, `px-2`, `px-2.5`).
- **Why:** in one row (a 30px select + a 26px button) the control heights do not align; in the Incidents form a 34px select mixes with 34px inputs (fine) but the list status select is 30px. Not a gate violation, but it reads as one system short.
- **Fix:** settle on two sizes: a row control `h-8` and a form control `h-9`, buttons follow `h-8`/`h-9` (not free vertical padding); one horizontal padding `px-2.5`.

### Typography

No R-06 violations. `font-sans` uses Instrument Sans (not the Inter/Geist default) and mono only for machine data (IDs, URLs, build logs: `Logs.tsx:28`, `Traces.tsx:24`, `admin-jobs.tsx:34`, `log-stream.tsx:111`). `uppercase tracking-wide` (0.025em) on Th/Stat is a dense-table convention, not a marketing "HOW IT WORKS" eyebrow. The only readability problem comes from contrast (ADM-01), not from the typeface.

### Motion

#### ADM-15 — Two `animate-pulse`s with no `motion-reduce`
- **Severity:** Medium
- **Rule compliance:** R-19, R-39
- **Location:** `resources/js/pages/Admin/AiChat.tsx:254`, `:804`
- **Tell:** `running ? 'animate-pulse bg-amber-400' : failed ? 'bg-red-400' : 'bg-emerald-400'` and `<p className="animate-pulse text-[12px] text-zinc-500">Thinking…</p>`
- **Why:** both mark a real state (a tool running, the model answering), so the pulse is not pure decoration. But (a) it does not stop under `prefers-reduced-motion: reduce` (there is no `motion-reduce` anywhere in the admin `resources/js`; the only match is in `welcome/terrain.ts`), and (b) the adjacent text already states the state, so the pulse only adds visual noise.
- **Fix:** `animate-pulse motion-reduce:animate-none` on both, or drop the pulse and leave a static dot + label. To announce the state to a screen reader, add `role="status" aria-live="polite"` to the "Thinking…"/"running…" row, not to the whole transcript.

### Performance/Web Vitals

#### ADM-16 — Whole-transcript re-render per token and index-based keys (INP risk, not measured)
- **Severity:** Low
- **Rule compliance:** R-40 (mechanism), R-35 (not measured)
- **Location:** `resources/js/pages/Admin/AiChat.tsx:399-417`, `:780-808` (key at `:794`); `resources/js/components/log-stream.tsx:109-117` (key at `:116`)
- **Tell:** every `text` delta calls `setMessages((current) => current.map(...))` then clones `parts`; the render maps every message and uses `key={index}` for parts. LogStream keeps 2000 lines (`current.slice(-1999)`) and renders all of them with `key={index}`.
- **Why:** render cost grows linearly with the conversation length for every token; index keys make React re-reconcile nodes that shift when a new part is inserted. This is a plausible INP cause, not a measured number: there is no trace/field data in this audit.
- **Fix:** at minimum a stable key `key={part.toolCallId ?? `${message.id}-${index}`}`, and split `Message`/`MessagePart` components with `memo` so only the last message re-renders. For LogStream, limit the render (e.g. the last 300 lines + a "load earlier" button) and use `key={`${line}-${index}`}`.

### Copy/Content

#### ADM-17 — Em dash used as the empty-value glyph
- **Severity:** High (absolute gate; small visual impact)
- **Rule compliance:** R-02
- **Location:** `resources/js/components/admin-shell.tsx:32` (`return '-'`), `resources/js/components/admin-jobs.tsx:39` (`job.lastError ?? 'no message'`), `resources/js/pages/Admin/Settings.tsx:162` (`row.provider ?? 'not available'`), `resources/js/pages/Admin/AbuseReports.tsx:158`, `:169`, `resources/js/pages/Admin/AiChat.tsx:775` (`|| 'none yet'`)
- **Tell:** the U+2014 `—` character is rendered in place of null: an empty timestamp, an empty error, an empty provider, an empty tool list.
- **Why:** R-02 forbids the em dash character in any text outside the documentation carve-out. This is not prose, but it is still rendered text; the gate is absolute, so it cannot be "considered table decoration".
- **Fix:** replace it with `'-'` (hyphen) or an honest word. `formatTime` returns `'-'`; `job.lastError ?? 'no message'`; `row.provider ?? 'not available'`; `(status?.tools ?? []).join(', ') || 'none yet'`.

#### ADM-18 — Mixed language: English nav and titles, Indonesian body and buttons
- **Severity:** Medium
- **Rule compliance:** C-1; R-16 (specific language); the AGENTS.md convention "UI copy is written in English; follow the wording already used on the surrounding screen. Do not mix languages within a single screen"
- **Location:** `resources/js/components/admin-shell.tsx:11-28` (Overview, Users, Providers, Usage, Infrastructure, Workers, Runs, Logs, Errors, Incidents, Findings, Traces, Abuse, Status, Settings); `resources/js/pages/Admin/Dashboard.tsx:50` ("Job queue"), `Errors.tsx:38` ("Failed jobs"), `AbuseReports.tsx:41` ("Abuse reports"), `:92` ("Cross-organization search"), `Providers.tsx:57` ("Assistant provider")
- **Tell:** at the time of the audit one screen held "Create incident" + "Failed deployments" + "Save"; the whole nav was English (except the "Admin" brand label), while buttons, empty states, and body copy were Indonesian. The status enums were also rendered raw: `{status.replaceAll('_', ' ')}` in `admin-shell.tsx:148`, the `queued`/`investigating`/`triaged` options in `AbuseReports.tsx:69-72` and `Incidents.tsx:111-114`.
- **Why:** the same user reads two vocabularies for the same thing; "Runs" and "Job" sit side by side with no mapping. It also directly violated the repo convention, not just a preference.
- **Fix:** pick one language for the nav, the card titles, and the enums, and map the enum labels in one place rather than rendering `replaceAll('_', ' ')` raw. After the translation pass the console is English; the lasting rule is: one language per screen, one shared `statusLabel` map instead of raw enum values.

#### ADM-19 — A document `lang` that does not match the UI language
- **Severity:** Medium
- **Rule compliance:** R-39
- **Location:** `resources/views/app.html:2` (the document shell, outside the file list but wrapping every page)
- **Tell:** the document declared `lang="en"` while all page copy was Indonesian.
- **Why:** a screen reader picks English pronunciation for Indonesian text; spell checkers and automatic translation also pick the wrong language. A wrong `lang` is worse than none because it activates the wrong pronunciation rules.
- **Fix:** set `lang` to the language the UI is actually written in. It is English now, so `lang="en"` is correct; the rule is that the attribute must match the copy, and change together with it.

#### ADM-20 — Success and failure share one amber "error" banner
- **Severity:** Low
- **Rule compliance:** C-1, R-31
- **Location:** `resources/js/pages/Admin/AiChat.tsx:516-530`, `:656-660`
- **Tell:** `setError(result.ok ? \`Provider OK, ${result.models ?? 0} models available.\` : (result.message ?? 'Failed.'))` rendered by `<div className="border-b border-amber-400/20 bg-amber-400/10 px-4 py-2 text-[12px] text-amber-200">`.
- **Why:** a success message ("Provider OK") appears in the same banner as an API failure, and both are warning yellow. The user has to read the sentence to know whether the action succeeded; color no longer carries meaning.
- **Fix:** separate the `notice` state from `error`: success `border-emerald-400/20 bg-emerald-400/10 text-emerald-200`, failure `border-red-500/20 bg-red-500/10 text-red-300`. `setError` only for failures.

## Fix Priority

1. **ADM-01** — sweep `text-zinc-500` → `text-zinc-400` and `text-zinc-600` → `text-zinc-400`/disabled-only (62 spots, one pass, biggest impact).
2. **ADM-06** — visible labels for 6 fields/selects, using the existing `Incidents.tsx:29-40` pattern.
3. **ADM-11 + ADM-12** — `cursor-pointer`/`disabled:cursor-not-allowed` plus `hover:`/`active:` on buttons, through one shared class string in TS.
4. **ADM-04** — admin nav: groups + `aria-current` + `font-medium`/border state + a `<details>` trigger below `md`.
5. **ADM-05** — console nav: `hidden md:flex` + a mobile menu; this is page overflow, not just tidiness.
6. **ADM-10** — archive button: `aria-label`, a ≥32–44px target, `text-zinc-400`, the row becomes a full `<button>`.
7. **ADM-17 + ADM-18 + ADM-19** — sweep the em dash, one language for nav/titles/enums, and a `lang` that matches the copy.
8. **ADM-07** — Dashboard: three triage numbers as the focus, the eight totals into a `<details>`.
9. **ADM-08** — `Empty` with `hint`/`action` (18 usages improve at once).
10. **ADM-09 + ADM-15 + ADM-16** — AiChat: cap the conversation list height, `motion-reduce:animate-none`, stable keys + `memo` per message.

## What is already right

- **No invented data (R-17, R-38).** Every number comes from a server prop: `counts.users ?? 0` … `counts.backups ?? 0` (`Dashboard.tsx:39-46`), `totals.*` (`Usage.tsx:31-38`). No "+12%" deltas, activity feed, or testimonials.
- **Status is never color-only.** `StatusBadge` always renders the status text inside the chip (`admin-shell.tsx:137-149`); the urgent Findings badge also contains the word "urgent" (`Findings.tsx:35-40`).
- **Every navigation target is real (R-24, R-26).** All 16 hrefs in `admin-shell.tsx:11-28` have a route in `src/routes/web.rs:133-157`; every button is a `<Form>` submit or has an `onClick` (e.g. `AiChat.tsx:249`, `:356`, `:616`). No dead controls.
- **Tables do not force the page to widen.** `Table` wraps `<table>` in `overflow-x-auto` (`admin-ui.tsx:53-58`), and the Incidents form uses `flex flex-wrap` (`Incidents.tsx:26`), so there is no overflow from the table/form itself.
- **Visual discipline: zero gradient, shadow, glow, decorative icon, emoji.** A grep for `gradient|shadow-|ring-|glow` across 21 files returns 0; one orange accent with semantic status colors (emerald/amber/red) over neutrals. The dark theme has a legitimate product reason (an operational console, R-21).
- **Aligned numbers and mono are limited.** `tabular-nums` on values (`admin-ui.tsx:7`, `:64`; `Usage.tsx:61-64`) and `font-mono` only for machine data (`Logs.tsx:28`, `Traces.tsx:24`), not for headings.

## Notes

- **The em dash only appears as a null glyph**, never in prose. Still recorded as ADM-17 because R-02 is absolute, but the fix is cosmetic: a `-`/word replacement is more honest, not a design problem.
- **`uppercase tracking-wide` on Th/Stat** (21+ spots) is a dense-table convention and not an R-06 tell; do not change it for the sake of "anti-slop".
- **10.5–13px type** is reasonable for a dense operational dashboard (purpose test), as long as contrast is fixed. Shrinking it further or enlarging everything would break the density.
- **The "Admin" capsule badge** (`admin-shell.tsx:71`, `rounded-full border ... uppercase`) is a real role label, not a decorative "AI Powered" badge; no need to remove it.
- **Three "→" arrows** (`admin-shell.tsx:117`, `Dashboard.tsx:68`, `:95`) all mark a drill-down to a page that exists; not an R-08 pattern.
- **Uniform page rhythm** (title + one Card + list) is consistent across 14 pages. For the deliberately RHYTHM 1 of this operational console that is right; do not add composition variety just to look "designed".
- **Input focus = `outline-none` + `focus:border-[#f6821f]`** (`Incidents.tsx:17`, `AiChat.tsx:115`): the replacement is valid (7.43:1 against the background), so it passes R-32, but it is only a 1px color change. `focus-visible:outline-2` would be clearer; optional.
- **Providers and Settings show the same OAuth/Email table** (`Providers.tsx:83-129` vs `Settings.tsx:78-129`) with different columns. This is product content duplication (C-3), not a visual pattern; decide one home before adding columns.
- **External fonts** are loaded through a third-party stylesheet in `<head>` (`app.html:7`). R-40 only forbids render-blocking scripts, so it is not a gate failure, but it is an LCP candidate; self-host or `preload` if there is measurement.
- **No `<img>/<video>/<iframe>`** anywhere in the scope, so the R-40 media clause (dimensions, `fetchpriority`, lazy) does not apply.
- **R-35 was not run**: this audit is static, with no build/browser click. Mobile layout findings are inferred from classes, and performance claims are marked "not measured".
- **No `DESIGN.md`/written dials yet** (R-31, R-37). The de-facto direction can be read as a dark operational console, dial ENERGY 1 / RHYTHM 1 / MOTION 1; write that one line in a design document so the next decision is not re-derived from scratch.
