# Anti-Slop Fix Log

Date: 2026-12-04. Basis: `ANTISLOP-AUDIT.md` (76 findings, 3 area reports).

Gates run after the changes: `npm run check` (54 files clean), `npm run types:check` (0 errors), `npm run build` (success), `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.

## P0 — done

| Finding | Fix | Evidence |
|---|---|---|
| PUB-09 reset-password flash never rendered | `Auth/ForgotPassword.tsx` reads `usePage().props.status` and renders `role="status"` | `src/http/middleware/handle_inertia_requests.rs:10` already shares the prop |
| ADM-01 / TEN-01 / PUB-01/02 contrast | 213 uses of `text-zinc-500`/`text-zinc-600` → `text-zinc-400`; `zinc-500/600` remains only on non-text dots | `grep -rn "text-zinc-500\|text-zinc-600" resources/js` = 0 |
| ADM-19 / TEN-19 / PUB-18 document `lang` | set `lang="id"` at the time (the UI was Indonesian); the later translation pass set `lang="en"` | `resources/views/app.html:2` |
| ADM-04/05 / TEN-05 nav with no mobile path | both shells: `hidden lg:flex` + a Menu button with `aria-expanded`/`aria-controls`, a `min-h-11` panel, `aria-current="page"` | `components/console-shell.tsx`, `components/admin-shell.tsx` |
| ADM-06 / TEN-21 / PUB-11 labels & semantics | shared `Field` with `htmlFor`/`aria-describedby`/`role="alert"`; search label + `sr-only`; button moved out of the `<label>`; Database & Backup became `<table>` + `scope="col"` | `components/ui.tsx`, `Databases/Index.tsx:84`, `Backups/Index.tsx:110` |
| TEN-07 modals with no Escape/focus | one shared `Modal` (`role="dialog"`, `aria-modal`, Escape, backdrop, close button); 6 modals migrated, the local `Modal`/`Field` deleted | `components/ui.tsx` |
| ADM-11 / ADM-12 affordances | `cursor: pointer` for `button` in `app.css` (attribute, not a new class) + `buttonClass` with hover/active/focus/disabled | `resources/css/app.css`, `components/ui.tsx` |
| ADM-10 / TEN-23 button targets & names | archive & delete-session buttons: `aria-label`, `size-8`, `aria-hidden` glyph; AiAgent tabs `role="tablist"/"tab"/aria-selected` + an active line | `Admin/AiChat.tsx`, `AiAgent/Index.tsx` |
| TEN-08 CPU null → 0 | the Dashboard capacity panel shows "Not measured" instead of a 0 meter | `pages/Dashboard.tsx` |
| TEN-09 / TEN-13 fake quotas | the `3`/`2`/`1` literals and `databases + 1` removed; only numbers from the server | `Projects/Index.tsx`, `Projects/Show.tsx`, `Usage/Index.tsx` |
| PUB-15 Error dead end | dark Error page with an `h1`, the status, two actions, `<Head>` | `pages/Error.tsx` |
| ADM-17 / TEN-18 em dash | 18 placeholders → "none yet"/an honest word | `grep -rn "—" resources/js` = 0 |

## P1 — done

- **Shared primitives** `resources/js/components/ui.tsx`: `buttonClass`, `inputClass`, `panelClass`, `statusLabel` (30 statuses, now English), `Badge`, `Dot`, `Stat`, `Empty`, `Field`, `Modal`. `admin-ui.tsx` was rebased onto these primitives.
- **Status map** 5 copies → one `statusLabel`; the mixed English/Indonesian labels removed (`Berjalan`, `Gagal`, `Antre`, `Membangun`, `Menerapkan`, `Selesai`; now `Running`, `Failed`, `Queued`, `Building`, `Deploying`, `Finished`). The admin nav is English too (Overview … Settings).
- **Auth**: one `AuthShell` + `authInputClass`/`authSubmitClass` (four pages), glow/grid/glass/shadow removed, `h-11` touch targets, errors wired with `aria-describedby`, AbuseReport follows the same pattern with a `#08090a` background.
- **Fonts**: `&display=swap`, `instrument-serif` dropped (unused), `theme-color` + `rel="icon"` added.
- **Dead payload**: `pages/Welcome.tsx`, `resources/js/welcome/`, `resources/images/{sky.webp,laravel.svg}`, `src/http/handlers/welcome.rs` + its `mod` deleted. The build no longer carries ~340 KB of dead assets.
- **Vendor split** (`vite.config.ts`): the `app.js` entry went from 351 KB to 5.7 KB; React+ReactDOM+Inertia moved into `inertia-*.js` (345 KB, hash stable across deploys). Page chunks stay separate.
- **Admin Dashboard** became a triage screen: failed Jobs / unhealthy Nodes / failed Deployments on top, the 8 platform totals inside `<details>`.
- **AiChat**: conversation list `max-h` + scroll, `motion-reduce:animate-none`, `role="status" aria-live="polite"`, stable keys, a success banner (emerald) separate from errors (red).
- **Panels/type**: `rounded-lg` → `rounded-xl` on same-level AiAgent panels; local `inputClass` removed in AiAgent/Settings/Domains.
- **Copy**: "waiting for the Node Agent (Phase 3)" → "CPU/RAM numbers are not available yet."; "database trigger" → "We create a personal Organization for you automatically."; the admin titles moved to English ("Job queue", "Failed jobs", "Abuse reports", "Cross-organization search").
- **Invitations** uses the same `#08090a` canvas.

## Still open (needs a decision or deliberately deferred)

1. **Product identity** (PUB-06, PUB-16): the `#f6821f` accent is identical to Cloudflare orange, the "S" monogram, and the name "Stealth" vs "Stealth Hosting". This is an owner decision, not a mechanical fix.
2. **`DESIGN.md`** does not exist yet. The de-facto direction: dark operational console, ENERGY 1 / RHYTHM 1 / MOTION 1.
3. **Type scale** (TEN-15) is not locked yet: a 9.5–24 px range remains, with three `h2` styles.
4. **Residual drift on untouched pages**: `Members/Index.tsx`, `Organizations/Index.tsx` (badge/role shapes), `Invitations/Show.tsx` (card style). Functional, and the contrast already passes.
5. **Local status maps** in `Databases/Index.tsx`, `Backups/Index.tsx`, `Domains/Index.tsx` (correct labels now, just not on the shared map).
6. **`Admin/Settings.tsx` vs `Admin/Providers.tsx`** show the same OAuth/Email table — duplicated product content, needs a decision on the single home.
7. **AiChat INP** (ADM-16): stable keys are in; `memo` per message and capping LogStream at 2,000 lines are not.
8. **Project/Service/Database quota readout**: the handlers do not send limit props, so the pages show a count without a denominator. If quotas should be visible again, add the prop in the handler.
9. **The 345 KB `inertia-*.js` chunk** is still large; that is React+Inertia itself. Further optimization only pays off with React Server Components/preact — outside the audit's scope.
10. **LCP/INP/CLS are not measured**; that needs a browser trace, not a static audit.
