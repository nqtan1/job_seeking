import type { ReactNode } from 'react'
import { cn } from 'cn'

/** Screens that work like an app, not a document (the shell's `fill` list, `app/DaybookShell.tsx`):
 *  from lg up the screen is exactly as tall as the window and each column scrolls on its own,
 *  so the header and the message box never move. On a phone they flow and the page scrolls. */
export function Workspace({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-h-0 flex-col gap-4 lg:h-full', className)}>{children}</div>
}

/** The columns of a workspace: fills what the header leaves; `cols` sets the grid (from lg). */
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
        'grid gap-8 lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]',
        cols,
        className,
      )}
    >
      {children}
    </div>
  )
}

/** One column: scrolls by itself from lg up. */
export const SCROLL = 'min-h-0 min-w-0 lg:h-full lg:overflow-y-auto'
