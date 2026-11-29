/**
 * Utility strings shared by more than one component. A class used by a
 * single file stays in that file; these are the console and auth primitives
 * that would otherwise drift apart, so a colour or focus ring changes once.
 *
 * Console rules: one graphite ramp, one green signal, hairline borders, no
 * hue gradients, no glows, controls 36px and radius 8.
 */

export const dangerButtonClass = [
  "cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--color-danger)]",
  "focus-visible:outline-offset-[2px] disabled:opacity-[0.45] disabled:cursor-not-allowed",
  "inline-flex items-center justify-center gap-[8px] min-h-[36px] py-[8px] px-[14px]",
  "rounded-control border border-transparent bg-[var(--color-danger)]",
  "text-ink text-[13px]! font-medium! whitespace-nowrap",
  "[transition:background-color_150ms_ease,transform_100ms_ease]",
  "[&:hover:not(:disabled)]:bg-[#e2505c] [&:active:not(:disabled)]:scale-[0.99]",
].join(" ");

export const secondaryButtonClass = [
  "supabase-btn-secondary font-medium focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]",
  "focus-visible:outline-offset-[2px] inline-flex items-center justify-center min-h-[36px]",
  "rounded-control border border-[var(--color-border)] bg-[var(--color-surface)]",
  "text-ink-console whitespace-nowrap no-underline",
  "[transition:background-color_150ms_ease,border-color_150ms_ease,color_120ms_ease,transform_100ms_ease]",
  "[&:hover:not(:disabled)]:border-[#3e443e] [&:hover:not(:disabled)]:bg-[var(--color-surface-raised)]",
  "[&:active:not(:disabled)]:scale-[0.99] disabled:opacity-[0.45] disabled:transform-none",
].join(" ");

export const dangerSecondaryButtonClass = `${secondaryButtonClass} text-[var(--color-danger)] hover:text-[#ff8a93]`;

export const compactSecondaryButtonClass = `${secondaryButtonClass} text-xs h-7 px-2.5`;

export const spacedSecondaryButtonClass = `${secondaryButtonClass} mt-3`;

export const credentialActionClass = [
  "[@media(max-width:400px)]:flex-auto focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]",
  "focus-visible:outline-offset-[2px] bg-[var(--color-surface)] text-[12.5px] font-medium",
  "[&:hover:not(:disabled)]:bg-[var(--color-surface-raised)] disabled:opacity-[0.55] disabled:cursor-not-allowed",
  "inline-flex items-center justify-center gap-[6px] min-h-[40px] py-[8px] px-[13px]",
  "rounded-control border border-[var(--color-border)] text-ink-console cursor-pointer",
  "[transition:background-color_120ms,color_120ms,border-color_120ms]",
  "[&:hover:not(:disabled)]:border-[#3e443e] [&:hover:not(:disabled)]:text-ink",
].join(" ");

export const credentialToggleClass = [
  "bg-[var(--color-surface)] [&:hover:not(:disabled)]:bg-[var(--color-surface-raised)] focus-visible:outline-2",
  "focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px] flex-none inline-flex",
  "items-center justify-center min-w-[40px] min-h-[40px] p-0 rounded-control border",
  "border-[var(--color-border)] text-ink-muted cursor-pointer",
  "[transition:background-color_120ms,color_120ms,border-color_120ms]",
  "[&:hover:not(:disabled)]:border-[#3e443e] [&:hover:not(:disabled)]:text-ink",
  "disabled:opacity-[0.55] disabled:cursor-not-allowed",
].join(" ");

export const createProjectButtonClass = [
  "text-[13px] font-medium focus-visible:outline-2",
  "focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px] h-[36px] py-0",
  "px-[14px] border border-transparent rounded-control bg-[var(--color-accent)]",
  "text-[#07130d] cursor-pointer hover:bg-[var(--color-accent-hover)]",
  "[transition:background-color_150ms_ease,transform_100ms_ease]",
  "active:scale-[0.99]",
].join(" ");

export const serviceMetaClass = [
  "service-meta grid p-0 gap-[20px_24px] m-0 grid-cols-[repeat(3,minmax(0,1fr))]",
  "[@media(max-width:860px)]:grid-cols-[repeat(2,minmax(0,1fr))] [&>div]:block [&>div]:min-w-0",
  "[&_dt]:mt-0 [&_dt]:mb-[4px] [&_dt]:mx-0 [&_dt]:text-ink-muted [&_dt]:text-[12px]",
  "[&_dt]:font-normal [&_dd]:m-0 [&_dd]:text-ink-console [&_dd]:text-[13px]",
  "[&_dd]:[overflow-wrap:anywhere]",
].join(" ");

export const dashboardLinkButtonClass = [
  "dashboard-link-button text-[12px] focus-visible:outline-2",
  "focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px] p-0 border-0",
  "text-ink-console [font:inherit] cursor-pointer underline decoration-[#3f453f] underline-offset-2",
  "hover:text-ink hover:decoration-[var(--color-accent)]",
  "[transition:color_120ms_ease,text-decoration-color_120ms_ease]",
].join(" ");

export const dangerLinkButtonClass = `${dashboardLinkButtonClass} is-danger`;

export const passwordToggleClass = [
  "focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[2px]",
  "absolute top-1/2 right-[6px] flex w-[32px] h-[32px] items-center justify-center",
  "-translate-y-1/2 border-0 rounded-control bg-transparent text-ink-muted cursor-pointer",
  "hover:text-ink-console",
].join(" ");

export const serviceDeleteButtonClass = [
  "inline-flex items-center justify-center w-[28px] h-[28px] rounded-control bg-transparent",
  "border border-transparent text-ink-muted cursor-pointer [transition:background-color_120ms,color_120ms,border-color_120ms]",
  "hover:border-[rgba(239,95,107,0.25)] hover:bg-[rgba(239,95,107,0.1)]",
  "hover:text-[var(--color-danger)]",
].join(" ");

export const adminRefreshButtonClass = [
  "inline-flex h-9 items-center gap-2 rounded-control border border-[var(--projects-border)]",
  "bg-[#141615] px-3 text-[12.5px] font-medium leading-none text-[var(--projects-text)]",
  "transition-colors hover:border-[var(--projects-border-hover)] hover:bg-white/[0.04]",
  "disabled:opacity-60",
].join(" ");

export const tableWrapClass = [
  "overflow-x-auto border border-[var(--color-border)] rounded-card bg-[var(--color-surface)]",
  "[@media(max-width:720px)]:border-0 [@media(max-width:720px)]:rounded-[0]",
  "[@media(max-width:720px)]:bg-transparent [@media(max-width:720px)]:overflow-visible",
].join(" ");

export const filterSelectClass = [
  "appearance-none bg-[var(--color-surface)] h-[34px] py-0 pr-[28px] pl-[10px] rounded-control border",
  "border-[var(--color-border)] text-ink-console text-[13px] cursor-pointer",
  "focus:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-1 outline-none",
].join(" ");

export const modalCloseClass = [
  "flex items-center justify-center w-[28px] h-[28px] rounded-control bg-transparent border-0",
  "text-ink-muted cursor-pointer [transition:color_150ms,background-color_150ms]",
  "hover:text-ink-console hover:bg-[var(--color-surface-raised)]",
].join(" ");

export const skipLinkClass = [
  "skip-link text-[var(--color-canvas)] fixed top-[16px] left-[16px] z-[10] py-[8px] px-[12px]",
  "rounded-control bg-[#eaeaea] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]",
  "focus-visible:outline-offset-[2px]",
].join(" ");

export const redeployBannerClass = [
  "mx-0 px-[14px] border text-[13px] mt-0 mb-[16px] py-[10px] border-[rgba(217,164,65,0.28)]",
  "rounded-control bg-[rgba(217,164,65,0.08)] text-[#e0b264]",
].join(" ");

export const credentialRowClass = [
  "[&:not(:first-child)]:border-t [&:not(:first-child)]:border-[var(--color-border)]",
  "[@media(max-width:400px)]:py-[10px] [@media(max-width:400px)]:px-[12px] flex flex-col",
  "gap-[4px] py-[12px] px-[14px] min-w-0",
].join(" ");

export const successBadgeClass = [
  "inline-flex items-center gap-[6px] rounded-control-sm border border-[var(--color-border)]",
  "bg-transparent px-[7px] py-[2px] text-[11px] font-normal leading-[1.4] text-ink-muted",
  "[&>svg]:h-3 [&>svg]:w-3",
].join(" ");

export const credentialValueClass = [
  "flex-auto [word-break:break-all]",
  "[font-family:var(--font-console-mono)] text-ink min-w-0",
  "text-[13.5px] leading-[1.5] [overflow-wrap:anywhere] min-h-[21px]",
].join(" ");
