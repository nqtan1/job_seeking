import type { ReactNode } from 'react'
import { cn } from 'cn'

/** Screens that work like an app, not a document (the shell's `fill` list, `app/DaybookShell.tsx`):
 *  in a wide and high window (`pane`, index.css) the screen is exactly as tall as the window and each column scrolls on its own,
 *  so the header and the message box never move. On a phone or in a short window they flow
 *  and the page scrolls. */
export function Workspace({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-h-0 flex-col gap-4 pane:h-full', className)}>{children}</div>
}

/** The columns of a workspace: fills what the header leaves, never less than 20rem (then
 *  the page scrolls); `cols` sets the grid (from lg). */
export function Split({
  cols,
  children,
  className,
}: {
  cols?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'grid gap-8 pane:min-h-80 pane:flex-1 pane:grid-rows-[minmax(0,1fr)]',
        cols,
        className,
      )}
    >
      {children}
    </div>
  )
}

/** One column: scrolls by itself in a `pane` window. */
export const SCROLL = 'min-h-0 min-w-0 pane:h-full pane:overflow-y-auto'
