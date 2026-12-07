/**
 * `cn` is Kumo's own clsx + tailwind-merge helper. Re-exported here because
 * `shadcn add` writes `import { cn } from '@/lib/utils'` into the components it
 * generates, and this keeps that import path pointing at the copy already in
 * the bundle instead of pulling a second class-merging library.
 */
export { cn } from '@cloudflare/kumo';
