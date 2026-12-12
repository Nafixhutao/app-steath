# Component preview

A small page for **looking at** the console components in a real browser, without
changing the application and without deploying. It renders the real components:

- `vendor/deployment-process.tsx` — a **byte-identical** copy from commit
  `919755c`, with its original Nucleo icons.
- Shared components from `resources/js/components/ui.tsx` (Badge, Dot, Stat,
  Field, Empty, buttons).

## Run it on your own machine

```bash
npm ci
npm run preview:components
```

Open the URL Vite prints — <http://localhost:5199>.

No extra step is needed: the icon package `nucleo-ui-essential-fill-duo-18` is
already listed in `package.json`, so `npm ci` installs it.

## Static build (optional)

```bash
npm run preview:components:build   # output in .scratch/component-preview/dist
```

`dist/` holds standalone HTML + assets with relative paths, so it can be opened over
`file://` or hosted anywhere. The folder is git-ignored.

## Why there are shims

Two files in `vendor/` are not part of the component:

| File | Reason |
| --- | --- |
| `vendor/lib-utils.ts` | `@/lib/utils` was deleted along with `e3ed0fe`, even though the component imports it. The contents are the same: a re-export of `cn` from Kumo. |
| `preview.css` | Its own Tailwind entry for this page. See below. |

So `deployment-process.tsx` itself stays completely unmodified.

## Why `preview.css` does not import `app.css`

`@import 'tailwindcss'` with no argument scans **the whole project root**. If this
file imported `resources/css/app.css`, every utility in `main.tsx` would be picked up
and land in `public/build` — the production CSS hash would change from
`98070add…` to `d45e94e0…` (129 extra selectors).

So two things are done:

1. `preview.css` reloads the Tailwind chain with an `@source` that points only at
   `resources/js` + Kumo, not the root.
2. `resources/css/app.css` gets one line `@source not
   '../../.scratch/component-preview'` so the preview folder never enters the
   application bundle. That line does not change the production build output — it has
   been verified by comparing the hash and CSS contents with the server.

`resources/js`, `resources/css`, and the application components are unchanged.

## Notes

- This folder is excluded from the repo lint/format (`vite.config.ts` →
  `ignorePatterns: ['.scratch/**']`), so `npm run check` stays at 63 files.
