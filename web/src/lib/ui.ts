// The app's shared class strings: one source, so every page draws the same surfaces as the landing.
// Combine with `cn(PANEL, 'space-y-3')`; `cn` merges, so a later class wins (e.g. `cn(PANEL, 'p-4')`).

/** The content surface (cards, side panels). Inside it, sub-items use `rounded-xl bg-muted/50 p-3`, no border. */
export const PANEL = 'rounded-2xl border bg-card p-5 text-card-foreground shadow-panel'

/** A softer, gradient surface for a hero or the Ask box. */
export const PANEL_SOFT = 'rounded-2xl border bg-linear-to-b from-card to-muted/30 p-5 sm:p-6'

/** Hover lift of a clickable card: moves only transform and shadow, and not at all when motion is reduced. */
export const LIFT =
  'transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0'

/** A section heading inside a page (the page title itself is in `Page`). */
export const H_SECTION = 'text-lg font-semibold tracking-tight'

/** The landing's quiet pill; `StatusBadge tone="outline"` renders it. */
export const PILL =
  'inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium text-muted-foreground'

/** A `<details>` summary without the native triangle. Put it on `<details className="group">` and add
 *  `<ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />` first. */
export const SUMMARY =
  'flex cursor-pointer list-none items-center gap-2 rounded-lg font-medium outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden'

/** Old cards inside a Daybook screen: they keep their logic and markup, their surface names map to Daybook tokens. */
export const DAYBOOK_SKIN =
  'space-y-6 [--accent-foreground:var(--ink)] [--accent:var(--paper)] [--border:var(--rule)] [--card-foreground:var(--ink)] [--card:var(--sheet)] [--input:var(--rule)] [--muted-foreground:var(--soft)] [--muted:var(--paper)] [--panel-shadow:none] [--primary-foreground:var(--paper)] [--primary:var(--ink)] [--radius:var(--control-radius)] [--ring:var(--vermilion)]'
