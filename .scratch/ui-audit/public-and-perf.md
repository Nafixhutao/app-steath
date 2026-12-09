# Anti-Slop Audit — Public/Auth Surfaces + Performance

Scope: `resources/js/pages/Welcome.tsx`, `Auth/{Login,Register,ForgotPassword,ResetPassword}.tsx`, `AbuseReport.tsx`, `Error.tsx`, plus repo-wide static performance evidence.
Mode: audit only. No project code was modified. Core Web Vitals were **not measured** (no browser trace, no CrUX), so this report names likely causes only (R-40, CORE-WEB-VITALS "Measure before optimizing").

Design Read observed (not declared anywhere in the repo; no `DESIGN.md` exists): *a hosting console auth for infrastructure operators, in a generic dark SaaS language, dial ENERGY 1 / RHYTHM 1 / MOTION 1.* The dials are consistent with a calm console, so the low dials are not the failure here. The failures are purpose-less decoration stacked on the entry surface, contrast, and a broken feedback path.

Severity follows the skill tiers: Hard Gate = HIGH, Purpose-Gate = MEDIUM, Quality Locks = LOW (with `R-03`/`R-25`/`R-39` kept HIGH because they are hard gates even though they read like craft rules).

---

## Visual Findings

### Color, glow, background

#### PUB-01 — HIGH — R-25 (contrast)
- Where: `resources/js/pages/Auth/Register.tsx:81`, `resources/js/pages/Auth/ForgotPassword.tsx:68`
- Tell: footer/meta copy at `text-[11.5px] text-zinc-600` on `#08090a`.
- Why: measured `#52525b` on `#08090a` = **2.58:1**, far under the 4.5:1 minimum for 11.5px text. This is the "light grey on dark grey" failure the rule names.
- Fix: replace `text-zinc-600` with `text-zinc-400` (7.78:1). Keep the size, or raise it to `text-[12.5px]`.

#### PUB-02 — HIGH — R-25 (contrast)
- Where: `Auth/Login.tsx:38,134`; `Auth/Register.tsx:24,30`; `Auth/ForgotPassword.tsx:23,29`; `Auth/ResetPassword.tsx:28,34`; `AbuseReport.tsx:17`
- Tell: all secondary body copy is `text-zinc-500`.
- Why: measured `#71717a` on `#08090a` = **4.12:1**, and on the login card `#0d0e10` = **4.00:1**. At 12px to 13px this is normal text, so it fails 4.5:1. The subtitle is the only explanation of what the screen does, which makes the miss costly.
- Fix: `text-zinc-400` for body copy, or lighten the token used for secondary text once (one token, all auth pages).

#### PUB-03 — HIGH — R-01 + R-07 + R-13 (gradient/glow, grid, glow dose)
- Where: `Auth/Login.tsx:12-17` (radial orange glow), `:18-26` (44px grid with a radial mask), `:36` (glass card); `Register.tsx:10-15`; `ForgotPassword.tsx:9-14`; `ResetPassword.tsx:14-19`
- Tell: every auth page is the same recipe: near-black page, orange radial glow at the top, a centered glass card, plus (on login) a masked blueprint grid.
- Why: this is the exact "generic centered card on a gradient/orb background" shape the brief flags, and it stacks three decoration layers (glow + grid + glass) that carry no hierarchy: the card is already the focal point. The grid is texture with no product meaning (nothing in a hosting console is a blueprint). The orange radial does mark brand, but as a page-wide wash it is R-01's "same gradient covering the whole page".
- Fix: keep the accent, drop the wash. Put the orange in one place that means something (the wordmark or a single focus ring), remove the grid entirely, and let the card sit on a solid surface. If some background texture is wanted, make it product-specific (a faint hostname/region pattern) and state the reason in `DESIGN.md`.

#### PUB-04 — MEDIUM — R-10 (glassmorphism dose)
- Where: `Auth/Login.tsx:36`, `Auth/Register.tsx:28`, `Auth/ForgotPassword.tsx:27`, `Auth/ResetPassword.tsx:32`; also `components/admin-shell.tsx:62`, `components/console-shell.tsx:64`
- Tell: `backdrop-blur` is the default surface for every auth card, plus both app headers.
- Why: the cards are `bg-[#0d0e10]/90` and `bg-white/[0.03]` over a near-solid dark page, so the blur has almost nothing to blur. It is glass as the character of the system, not an accent, and each use forces a composited layer (see PERF-07).
- Fix: make auth cards opaque (`bg-[#0d0e10]`) and delete `backdrop-blur`. If one surface must be glass, keep it on the sticky header only and write the reason.

#### PUB-05 — MEDIUM — R-12 (shadow without elevation)
- Where: `Auth/Login.tsx:36` (`shadow-[0_24px_70px_-32px_rgba(0,0,0,0.95)]`), `Register.tsx:28`, `ForgotPassword.tsx:27`, `ResetPassword.tsx:32` (`0_20px_60px_-30px`)
- Tell: every card carries a 60-70px soft shadow.
- Why: nothing overlaps anything on these pages, so there is no elevation to communicate. The shadow only adds softness, which is the "whole page feels like it is floating" tell.
- Fix: remove the shadows; separate the card with the border and a slightly lighter surface. If the card must lift, use one small shadow and write why.

#### PUB-06 — MEDIUM — R-20 + R-30 (identity, clone risk)
- Where: `Auth/Login.tsx:11,30`; `Auth/Register.tsx:19`; `Auth/ForgotPassword.tsx:18`; `Auth/ResetPassword.tsx:23`
- Tell: swap "Stealth Hosting" for any other name and the screens are unchanged; the accent is `#f6821f`, the same orange Cloudflare publishes as its brand color.
- Why: the logo test in the core fails: a letter in an orange square, a dark page, and a centered card are the AI default for "developer SaaS". Borrowing a well-known vendor's exact accent makes the resemblance stronger, not weaker.
- Fix: decide the identity before more polish, for example a host/region motif, a distinctive type pairing, or a status line that shows real node health on the login page ("Jakarta · 3 healthy nodes"). Then write one line in `DESIGN.md` for the color and the mark.

### Layout, consistency, states

#### PUB-07 — MEDIUM — R-05 + R-11 + R-31 (design system drift)
- Where: `Login.tsx:28` (`max-w-[380px]`, `rounded-2xl`, `p-7`, `h1 text-[21px]`, brand centered) vs `Register.tsx:17,28,29` (`max-w-[360px]`, `rounded-xl`, `p-6`, `h1 text-[17px]`, brand left) and the same in `ForgotPassword.tsx:16,27,28`, `ResetPassword.tsx:21,32,33`; `AbuseReport.tsx:15,16` (`max-w-[560px]`, `rounded-xl`, `h1 text-[22px]`)
- Tell: four screens of one flow use three card widths, two radii, three heading sizes, and two brand-header alignments; the user sees the layout shift when navigating Login to Register to Forgot.
- Why: this is not a style choice, it is four copies of one screen that drifted. Radius and width stop being hierarchy tools and become accidents (R-11), and no single reason covers the set (R-31).
- Fix: extract one shared `AuthCard` (max width, radius, padding, heading scale, brand header) as a TSX component and render all four through it. Keep `AbuseReport` on the same card but wider, deliberately.

#### PUB-08 — LOW — R-06 (generic uppercase tracking)
- Where: `Register.tsx:105`, `ForgotPassword.tsx:37`, `ResetPassword.tsx:44,63,82`
- Tell: field labels are `text-[11.5px] font-medium tracking-wide uppercase`; `Login.tsx:46,65` uses sentence case instead.
- Why: wide-tracked 11.5px uppercase is the stock "technical form" label treatment, and here it is also inconsistent inside one flow. At this size the tracking hurts legibility more than it helps.
- Fix: one label style for all fields, sentence case at 12.5px with `text-zinc-300`. If uppercase is a deliberate console convention, apply it to Login too and state the reason.

#### PUB-09 — HIGH — R-26 + R-27 (dead feedback path)
- Where: `Auth/ForgotPassword.tsx:33-65` (form) and `src/http/middleware/handle_inertia_requests.rs:10` (the flash `status` is shared) vs `src/http/handlers/passwords.rs:38` (`Redirect::back().with("status", ...)`)
- Tell: the backend flashes a success message, but the page never reads `status`, so submitting the form returns to an identical screen with no confirmation.
- Why: this is a hard-gate failure, not a polish issue: the user cannot tell whether the email was sent, and the most likely reaction is to submit again. The framework already gives the page the data.
- Fix: read `usePage().props.status` and render it above the form as a `role="status"` block (emerald border, same pattern already used at `AbuseReport.tsx:22-26`). Add the empty/error states around it while there.

#### PUB-10 — MEDIUM — R-32 (focus indicator)
- Where: `Register.tsx:112`, `ForgotPassword.tsx:46`, `ResetPassword.tsx:53,72,90` (`focus:ring-2 focus:ring-[#f6821f]/15`), `Login.tsx:54,75` (`focus:ring-4 .../10`), `AbuseReport.tsx:4,75` (border-color only, no ring)
- Tell: every input sets `outline-none`; the replacement is a border-color change plus a ring at 10-15% alpha. AbuseReport has no ring at all, and its `select`/`textarea` (`:52,75`) get only the border.
- Why: a 2px ring at 15% orange over `#08090a` blends to roughly `rgb(44,27,13)`, about 1.6:1 against the page, under the 3:1 non-text minimum. The border change alone is a 1px cue. Keyboard users can lose the field on a dark page, which is the failure R-32 names.
- Fix: one stronger focus token across all public inputs, e.g. `focus:ring-2 focus:ring-[#f6821f]/60` plus `focus:border-[#f6821f]`, and add the same to the AbuseReport `select`/`textarea`/submit button.

#### PUB-11 — MEDIUM — R-39 (error association)
- Where: `Register.tsx:114`, `ForgotPassword.tsx:49-53`, `ResetPassword.tsx:55-59,74-78`, `AbuseReport.tsx:43-47`
- Tell: validation errors are plain `<span>` siblings with no `aria-describedby`, no `role="alert"`, and no `aria-invalid` (only `Login.tsx:53,74` sets `aria-invalid`).
- Why: a screen reader user gets no announcement that the field failed, and the visible error is not associated with its input. The message also disappears on the next keystroke with no live region.
- Fix: give each input an `id`, set `aria-describedby` to the error id, add `aria-invalid` on error, and wrap the error in `role="alert"` (or use one live region per form).

#### PUB-12 — HIGH — R-03 + R-39 (touch targets)
- Where: `AbuseReport.tsx:4` (`h-[38px]` inputs), `:116` (`h-[38px]` button), `:75` textarea; `Register.tsx:72,112`, `ForgotPassword.tsx:46,59`, `ResetPassword.tsx:72,90,97` (`py-2.5` + 13.5px text ≈ 40px tall)
- Tell: public form controls are 38-40px tall; the minimum tap target is 44px.
- Why: these are the controls a phone user must hit to report abuse or reset a password, often under stress. 38px also makes the AbuseReport row look denser than the auth flow for no stated reason.
- Fix: `h-11` (44px) on inputs and submit buttons, matching `Login.tsx:54,75,125`. If a denser report form is intentional, keep 44px minimum height and reduce outer spacing instead.

#### PUB-13 — MEDIUM — R-20 + C-3 (implementation detail as user copy)
- Where: `Auth/Register.tsx:31`
- Tell: "A personal Organization is created automatically by a database trigger when the account signs in."
- Why: a database trigger is an implementation detail. The user needs to know what they get, not how it is created; the sentence reads like a changelog leaked into the product.
- Fix: "We create a personal Organization for you automatically." Delete the trigger reference. Same for the word "console" at `:24` if the product does not use that term elsewhere.

#### PUB-14 — LOW — R-16 + repo convention (mixed language)
- Where: `Login.tsx:39` ("project, Service, Deployment"), `:46,65` ("Email", "Password"); `Register.tsx:24` ("console"), `:31` ("Organization"); `AbuseReport.tsx:3` (`inputClass` is code, fine)
- Tell: English product nouns inside Indonesian sentences, with inconsistent capitalization ("Service" capitalized, "project" not).
- Why: `AGENTS.md` asks for one language per screen; the mixed line reads unpolished even though the rest of the copy is good Indonesian.
- Fix: pick one language and one capitalization for the product nouns in the surrounding copy. Do not translate the field names users expect from password managers ("Email" is fine); fix the prose.

#### PUB-15 — HIGH — R-21 + R-34 + R-39 + C-2 (error page dead end)
- Where: `resources/js/pages/Error.tsx:11-17`
- Tell: a flat white page with a grey status line and message, no `<Head>`, no `h1`, no link back, inside an otherwise all-dark product. It is reached through `src/http/middleware/handle_inertia_requests.rs:15`.
- Why: the moment something fails, the product changes theme and stops being usable. The user gets a status code and no next action, and a screen reader gets no heading. This is the "sterile default" plus a resilience failure at the worst possible time.
- Fix: render the error inside the console's dark surface, one `h1` ("Page not found" / "Something went wrong"), the status as small muted text, and two real actions: "Back to the dashboard" and "Sign in". Add `<Head title>`.

### Assets, typography, smaller items

#### PUB-16 — LOW — R-23 (invented brand mark)
- Where: `Login.tsx:30-33`, `Register.tsx:19-25`, `ForgotPassword.tsx:18-24`, `ResetPassword.tsx:23-29`
- Tell: the brand is a letter "S" in an orange rounded square, and the name is "Stealth Hosting" on Login but "Stealth" everywhere else.
- Why: the monogram is indistinguishable from a confirmed logo, which R-23 treats as an asset that needs explicit direction. The name mismatch is a second identity decision made twice.
- Fix: confirm the mark and the name with the owner; until then use the product name as text and one name everywhere.

#### PUB-17 — LOW — R-05 + C-3 (dead demo surface)
- Where: `resources/js/pages/Welcome.tsx:12-36`; route: `src/routes/web.rs:11` redirects `/` to `/login`, and `src/http/handlers/welcome.rs` is never referenced
- Tell: the framework's WebGPU terrain demo is still in the page tree: no `h1`, no `<Head>`, no product content, only a Laravel logo and an English "Documentation" link.
- Why: it is not reachable, so it is not shipping slop, but it is a template section that survives only because the scaffold had it (C-3). If anyone re-enables `/`, the product's first impression is a decorative shader with no headline.
- Fix: delete `Welcome.tsx`, `resources/js/welcome/`, the two images, and `src/http/handlers/welcome.rs` (see PERF-05). If a public landing page is wanted, build it from the product's real story.

#### PUB-18 — MEDIUM — R-39 + WEB-BASELINE (document language)
- Where: `resources/views/app.html:2` (the document shell)
- Tell: the document was marked English while every page in scope was Indonesian.
- Why: screen readers pronounce Indonesian copy with English phonetics, and search engines get the wrong language. This is a whole-document level failure.
- Fix: set `lang` to the language the copy is actually written in. It is English now, so `lang="en"` is correct; the rule is that the attribute and the copy change together.

#### PUB-19 — LOW — invalid utility
- Where: `resources/js/pages/Welcome.tsx:28` (`text-zinc-450`)
- Tell: the class does not exist in the zinc scale; `grep -c "zinc-450" public/build/assets/app-B5ilA0iq.css` returns `0`.
- Why: no CSS is emitted, so the link inherits `#706f6c` instead of the intended tone. It is a silent typo, the kind that only appears because the page was never looked at.
- Fix: `text-zinc-400` (and delete the page per PUB-17).

#### PUB-20 — LOW — palette/radius drift on the public report form
- Where: `AbuseReport.tsx:14` (`bg-[#0a0b0d]`), `:15` (`rounded-xl` card, `p-7`), `:4` (`rounded-md` inputs), `:116` (`text-[#07130d]` on orange)
- Tell: the third public surface uses a different page black, a different radius scale, and a green-tinted near-black for button text (`#07130d`) that appears nowhere else.
- Why: two blacks and a stray green-black are palette noise (R-29 is not exceeded, but the token set is incoherent), and the radius change makes the form read as a different product.
- Fix: use `#08090a`, `rounded-lg` for controls, `rounded-xl` for the card, and `text-black` for the button. One page black for all public surfaces.

#### PUB-21 — LOW — typography floor
- Where: `Welcome.tsx:28` (`text-[11px]`); `Register.tsx:81,105`, `ForgotPassword.tsx:37,68`, `ResetPassword.tsx:44,63,82`, `AbuseReport.tsx:44,63,78,90,107` (`text-[11.5px]`)
- Tell: 11px and 11.5px text on the entry surfaces.
- Why: below 12px is hard to read on a phone and on low-DPI screens; 11.5px is also where the 2.58:1 zinc-600 failure lands, which compounds it.
- Fix: 12.5px minimum for text; 12px only for genuinely secondary metadata. Use size and weight, not sub-12px, to quiet things down.

#### PUB-22 — LOW — WEB-BASELINE (link hardening)
- Where: `Welcome.tsx:25-29` (`target="_blank"` with no `rel`)
- Tell: the external `https://laravel.com/rust/docs` link opens a new tab without `rel="noopener noreferrer"`.
- Why: the baseline asks for it; without `noopener` the new tab can reach `window.opener`.
- Fix: add `rel="noopener noreferrer"` (or delete the page).

---

## Performance Findings

Measured with `ls -l public/build/assets`, `stat -c%s`, and `gzip -c | wc -c`. All numbers below are from this build (`public/build`, 51 files, 1.1M total).

| Chunk | Raw bytes | Gzip bytes |
|---|---:|---:|
| `app-D2h0ByLx.js` (entry) | 351,198 | 108,627 |
| `app-B5ilA0iq.css` | 47,062 | 8,736 |
| `terrain-BApug-1Y.js` | 165,374 | 50,719 |
| `sky-BTTfQZfb.webp` | 167,080 | 166,796 |
| `Show-BPR-WhOb.js` (largest page) | 20,102 | - |
| `AiChat-BBdGUM-Y.js` | 15,258 | - |
| `Login-CghkPWBf.js` | 4,954 | - |

#### PERF-01 — HIGH — R-40 (font-display)
- Evidence: `resources/views/app.html:7` requests `https://fonts.bunny.net/css?family=instrument-sans:400,500,600|instrument-serif:400,400i`; fetching that URL returns `@font-face` blocks with **no `font-display` declaration at all**, so the default `auto` block period applies.
- Impact: text can stay invisible for up to ~3s while the font downloads, on the exact screen (login) where the user is trying to type. This is a render-blocking third-party dependency in front of the first paint.
- Fix: append `&display=swap` to the URL (Bunny supports it) or self-host the two woff2 files with `font-display: swap`. Keep the existing `preconnect` at `:6`.

#### PERF-02 — HIGH — R-40 (render-blocking third-party CSS)
- Evidence: `resources/views/app.html:6-10`: `preconnect` to `fonts.bunny.net`, then a stylesheet `<link>` to the same origin, then `vite("resources/js/app.tsx", ...)`.
- Impact: the browser must resolve and download a third-party stylesheet before it can paint anything; TTFB to Bunny is outside the app's control. On a cold connection this is the LCP path for every page, including the dashboard.
- Fix: self-host the two fonts in `public/` (removes the third-party origin entirely, allows `font-display: swap` and a preload for the 400/500 faces), or at minimum load the Bunny CSS with `media="print" onload` swap or inline `@font-face` in `app.css` with `font-display: swap`. Both keep the Tailwind-only rule: no new CSS classes, only the framework's `@theme`/`@font-face` surface if self-hosting.

#### PERF-03 — MEDIUM — unused font family
- Evidence: `app.html:7` loads `instrument-serif:400,400i`; `grep -rn "font-serif" resources/js` returns no usage, and `resources/css/app.css:13` only declares the token. The only `font-serif` in the repo is `docs/architecture-review-20261116.html`, which `@source not '../../src'` and the lint ignores exclude from the build.
- Impact: two extra font files and two extra `@font-face` rules for every visitor, inflating the font CSS and adding potential swap work.
- Fix: remove `instrument-serif` from the Bunny URL and the `--font-serif` token, unless a serif is about to be used (then use it on a real element and say why).

#### PERF-04 — MEDIUM — monolithic entry chunk, no vendor split
- Evidence: `public/build/manifest.json` shows `resources/js/app.tsx` -> `assets/app-D2h0ByLx.js` with only `_rolldown-runtime` as an import; all React/ReactDOM/Inertia code is in that entry. `vite.config.ts` has no `build.rollupOptions.output.manualChunks` (config ends at `server.watch`).
- Impact: 351,198 raw / 108,627 gzip must download before any page can hydrate, and because vendor code sits in the entry, every app deploy invalidates the whole framework cache. The page chunks themselves are tiny (Login 4,954 B), so the entry dominates first load on `/login`.
- Fix: split vendor with `manualChunks` (`react`, `react-dom`, `@inertiajs/react` in one stable chunk) so deploys keep the vendor hash. Do not add a library to "fix" this; only split what exists.

#### PERF-05 — MEDIUM — assets built for an unrouted page
- Evidence: `src/routes/web.rs:11` redirects `/` to `/login`; `src/http/handlers/welcome.rs` is never called. Yet the build emits `Welcome-BTEzLn6I.js` 1,540 B, `terrain-BApug-1Y.js` 165,374 B, `sky-BTTfQZfb.webp` 167,080 B, and `laravel-CCbr4B_e.svg` 6,561 B (340,555 B total), and the entry's `__vite__mapDeps` lists the Welcome chunk.
- Impact: ~340 KB of dead payload kept in `public/build`, plus a dead Rust handler and a `mod welcome` import. Nothing is downloaded at runtime, but it inflates the image and the deploy artifact, and it is the kind of dead surface that gets re-enabled later.
- Fix: delete `resources/js/pages/Welcome.tsx`, `resources/js/welcome/`, `resources/images/{sky.webp,laravel.svg}`, and `src/http/handlers/welcome.rs` plus its `mod` line. The build then drops all four assets.

#### PERF-06 — MEDIUM — R-40 (unsized media, CSS-background hero)
- Evidence: `Welcome.tsx:65-68` paints `sky.webp` as an inline `backgroundImage` on a div; `Welcome.tsx:19-24` renders `<img src={laravel} className="h-6 w-auto">` with no `width`/`height`.
- Impact: the largest image is a CSS background, so it is invisible to the preload scanner and cannot carry `fetchpriority="high"`; the SVG img has no intrinsic size, so the footer can shift when it decodes. If `/` is ever served, this is both an LCP and a CLS defect.
- Fix: if the page survives, render the sky as an `<img>` (or `<picture>`) with explicit `width`/`height`, `fetchpriority="high"`, no `loading="lazy"`, and give the Laravel mark `width={24} height={24}`. If it is deleted (PERF-05), the finding disappears.

#### PERF-07 — MEDIUM — backdrop-filter cost
- Evidence: `Auth/Login.tsx:36`, `Auth/Register.tsx:28`, `Auth/ForgotPassword.tsx:27`, `Auth/ResetPassword.tsx:32`, `components/admin-shell.tsx:62`, `components/console-shell.tsx:64`.
- Impact: each `backdrop-blur` creates a composited layer that must re-sample the paint behind it (here a full-viewport radial gradient, and on Login also a masked grid). On low-end Android this is measurable main-thread/paint work for a card that is already 90% opaque, so the visual result is zero and the cost is not.
- Fix: remove `backdrop-blur` where the surface is effectively opaque (all four auth cards). Keep it only on the two sticky headers, where content actually scrolls underneath.

#### PERF-08 — LOW — missing page metadata
- Evidence: `resources/views/app.html:3-12` has charset, viewport, fonts, and vite, but no `<meta name="description">`, no `<meta name="theme-color">` (the app is `#08090a`), and no `<link rel="icon">` even though `public/favicon.ico` exists.
- Impact: nothing breaks, but link previews and mobile browser chrome get defaults, and the favicon is discovered only by the implicit `/favicon.ico` request rather than declared.
- Fix: add `theme-color` `#08090a` and an explicit icon link. A description on a login-gated console is optional.

#### PERF-09 — LOW — R-19 (endless render loop)
- Evidence: `resources/js/welcome/terrain.ts:15` (`COLUMNS * ROWS` = 179,200 instances), `:25` checks `prefers-reduced-motion`, `:28-44` `frameLoop` runs continuously; reduced motion freezes `time` but keeps drawing.
- Impact: if the page were served, it would animate a 179k-instance WebGPU scene forever, draining battery and GPU on a page with no content. This is the "endless loop" motion failure, not just a perf one.
- Fix: stop the loop after the 2.4s intro (`INTRO_SECONDS` at `:5`) when nothing changes, and skip the loop entirely under `prefers-reduced-motion`. Deleting the page (PERF-05) removes the issue.

#### PERF-10 — LOW — no reduced-motion guard for shipped transitions
- Evidence: `grep -rn "prefers-reduced-motion\|motion-reduce" resources/js resources/css` returns only `terrain.ts:25`; every auth input/button uses `transition` (`Login.tsx:54,125`, `Register.tsx:72`, etc.).
- Impact: the transitions are short color/scale changes, so the practical harm is small, but the repo ships no `motion-reduce:` variant anywhere, which means the first real animation added will ignore the preference.
- Fix: apply `motion-reduce:transition-none` on the shared button/input class strings, and keep the terrain check if the page survives.

### What the numbers say, in one line
Entry 351,198 B raw / 108,627 B gzip carries the whole framework; CSS is small at 47,062 B / 8,736 B gzip; page chunks are properly split (40 dynamic entries, 344,279 B total, largest page 20,102 B); the only oversized payloads are the two dead Welcome assets.

---

## Fix Priority

1. **PUB-09** — the forgot-password success message never renders; the form looks broken after submit. (`ForgotPassword.tsx:33-65`, `handle_inertia_requests.rs:10`)
2. **PUB-01 + PUB-02** — Contrast: 2.58:1 footer text and 4.12:1 body copy on the entry surface. (`Register.tsx:81`, `Login.tsx:38`)
3. **PERF-01 + PERF-02** — Font CSS with no `font-display` and a render-blocking third-party stylesheet in `<head>`. (`app.html:6-7`)
4. **PUB-03** — Remove the glow + grid + glass stack from the auth background, keep one accent. (`Login.tsx:12-26`)
5. **PUB-12** — 38-40px controls under the 44px tap minimum on the public report and reset forms. (`AbuseReport.tsx:4,116`)
6. **PUB-15** — Error page: white, no heading, no way back. (`Error.tsx:11-17`)
7. **PUB-07** — One shared auth card; four screens currently use three widths and two radii. (`Login.tsx:28` vs `Register.tsx:17`)
8. **PERF-05** — Delete the unrouted Welcome page and its 340 KB of assets. (`routes/web.rs:11`)
9. **PUB-10 + PUB-11** — Keyboard focus and announced validation errors on every auth field. (`Register.tsx:112-114`)
10. **PUB-18** — a `lang` attribute that matches the copy. (`app.html:2`)

---

## What is already right

- **No em dash** in any in-scope file (`grep -rn "—"` over the seven pages and `app.html` returns nothing); the CTA copy is specific ("Sign in", "Send link", "Save password", "Send report"), not "Get Started" (R-15 PASS).
- **Radius is not uniformly pill-shaped**: controls use `rounded-lg`/`rounded-md`, cards `rounded-xl`/`rounded-2xl`, the mark `rounded-md` (R-11 PASS at page level; drift is PUB-07).
- **Palette is restrained**: one orange accent plus neutrals and semantic red/emerald (R-29 PASS). The drifting second black (PUB-20) is a token problem, not palette sprawl.
- **No fabricated numbers, testimonials, logos, or trust claims** on any public surface (R-17, R-18, R-36 PASS). The abuse form's success copy is honest.
- **No template landing page**: no hero, no trusted-by bar, no 3-step section, no pricing card, no bento, no fake terminal, no FAQ. The console goes straight to login, which is the right call for the product.
- **All auth links resolve**: `/forgot-password`, `/register`, `/login`, `/reset-password`, `/abuse-report` all exist in `src/routes/web.rs:11-31` (R-24 PASS).
- **Forms are real**: Inertia `<Form>` with server validation, `processing` disables the submit and changes its label, errors render per field (C-2 PASS, except the missing success state in PUB-09). `grep useForm` returns 0; the `<Form>` component is the lighter choice.
- **Code splitting works**: every page is a dynamic entry in `public/build/manifest.json` (40 page chunks), and `app.html:10` passes the current page component to `vite()` so the page chunk is known at render time. `vgpu` is not in the entry chunk (`grep -c vgpu app-*.js` = 0).
- **No heavy libraries in the entry**: `package.json` has no icon pack, chart library, date library, or animation library. No `loading="lazy"` misuse, and the only `<img>` is decorative.
- **Reduced motion is respected** in the one place with continuous motion (`terrain.ts:25`), even though the loop still runs (PERF-09).
- **Viewport meta allows zoom** (`app.html:5`), semantic `main` on every auth page, `h1` present on Login/Register/Forgot/Reset/AbuseReport, visible labels on every field, and `aria-label` on the password toggle (`Login.tsx:81-83`).

---

## Notes

- **Delivery Gate**: not run as PASS/FAIL, because this is an audit of an existing product with known FAILs (R-25, R-26, R-39, R-40) and no design change was made. The gate belongs to the fix pass, after the numbered items above are approved.
- **No runtime measurement**: LCP, INP, and CLS were not measured. PERF findings name likely causes from source and build output only; do not quote them as field results (R-36, R-40).
- **No `DESIGN.md`**: the repo has `GLOSSARY.md` but no direction document, so the auth surfaces were built without written direction. The identity findings (PUB-06, PUB-16) cannot be resolved by the filter alone; they need an owner decision.
- **Welcome.tsx is dead code**, not a live landing page: `/` is a redirect (`src/routes/web.rs:11`) and the handler is unrouted. It was audited because it was in scope, but its visual findings (PUB-17, PUB-19, PUB-22) are lower priority than the reachable ones.
- **`Error.tsx` is reachable for every status** via `handle_inertia_requests.rs:15`, so it is the highest-traffic page after login and deserves the same card treatment as the auth flow.
- **Fix constraints honored**: every fix above uses Tailwind utilities in JSX, one shared TSX component, or framework-level `@font-face`/`@theme` in `app.css`. No new CSS classes, files, `@apply`, or `@import` is proposed.
- **Copy**: at the time of the audit the copy was Bahasa Indonesia, matching the surrounding pages. The console is now English end to end; the lasting rules are the mixed-language finding in PUB-14 and "one language per screen" from `AGENTS.md`.
- Files read for this audit: the four skill files (`antislop/SKILL.md`, `antislop-ui/SKILL.md`, `WEB-BASELINE.md`, `CORE-WEB-VITALS.md`), the seven pages above, `app.tsx`, `app.html`, `app.css`, `package.json`, `vite.config.ts`, `manifest.json`, `passwords.rs`, `auth.rs`, `abuse.rs`, `handle_inertia_requests.rs`, `web.rs`, `welcome.rs`, `terrain.ts`.
