// Preview shim for `@/lib/utils`, which commit 919755c added and e3ed0fe
// removed along with the component. The original file only re-exported `cn`
// from Kumo, so this is the same one-liner — it lets the component stay
// byte-identical instead of editing its import.
export { cn } from '@cloudflare/kumo';
