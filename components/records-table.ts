/**
 * Styling for the DNS, Environment, and Volume tables. The declarations are
 * ancestor-scoped utilities rather than a CSS class so the table cannot drift
 * from the utility layer; the 720px block turns rows into labelled cards.
 */
export const recordsTableClass = [
  "w-full text-left tabular-nums m-0 text-[13px] border-collapse",
  "[&_th]:py-[10px] [&_th]:px-[14px] [&_th]:border-b [&_th]:border-b-[var(--color-border)] [&_th]:bg-[var(--color-surface)] [&_th]:text-ink-muted [&_th]:text-[12px] [&_th]:font-normal [&_th]:whitespace-nowrap",
  "[&_td]:py-[10px] [&_td]:px-[14px] [&_td]:border-b [&_td]:border-b-[var(--color-border)] [&_td]:text-ink-console [&_td]:text-[13px] [&_td]:align-middle [&_tbody_tr]:[transition:background-color_0.12s_ease] [&_tbody_tr:hover]:bg-[rgba(255,255,255,0.02)] [&_tbody_tr:last-child>td]:border-b-0",
  "[&_code]:py-[2px] [&_code]:px-[6px] [&_code]:rounded-[var(--radius-control-sm)] [&_code]:bg-[var(--color-surface-raised)] [&_code]:text-ink-console [&_code]:text-[12px] [@media(max-width:760px)]:[&_td]:whitespace-nowrap",
  "[@media(max-width:720px)]:block [@media(max-width:720px)]:w-auto [@media(max-width:720px)]:[&_thead]:hidden [@media(max-width:720px)]:[&_tbody]:grid [@media(max-width:720px)]:[&_tbody]:gap-[10px] [@media(max-width:720px)]:[&_tbody_tr]:grid [@media(max-width:720px)]:[&_tbody_tr]:grid-cols-[repeat(2,minmax(0,1fr))] [@media(max-width:720px)]:[&_tbody_tr]:gap-[12px_16px] [@media(max-width:720px)]:[&_tbody_tr]:p-[14px] [@media(max-width:720px)]:[&_tbody_tr]:border [@media(max-width:720px)]:[&_tbody_tr]:border-[var(--color-border)] [@media(max-width:720px)]:[&_tbody_tr]:rounded-card [@media(max-width:720px)]:[&_tbody_tr]:bg-[var(--color-surface)] [@media(max-width:720px)]:[&_tbody_tr:hover]:bg-[var(--color-surface)]",
  "[@media(max-width:720px)]:[&_td]:min-w-0 [@media(max-width:720px)]:[&_td]:p-0 [@media(max-width:720px)]:[&_td]:border-0 [@media(max-width:720px)]:[&_td]:text-[13px] [@media(max-width:720px)]:[&_td]:[overflow-wrap:anywhere] [@media(max-width:720px)]:[&_td::before]:block [@media(max-width:720px)]:[&_td::before]:mb-[4px] [@media(max-width:720px)]:[&_td::before]:text-ink-muted [@media(max-width:720px)]:[&_td::before]:text-[11px] [@media(max-width:720px)]:[&_td::before]:font-normal [@media(max-width:720px)]:[&_td::before]:content-[attr(data-label)] [@media(max-width:720px)]:[&_code]:whitespace-normal [@media(max-width:720px)]:[&_code]:[overflow-wrap:anywhere]",
].join(" ");
