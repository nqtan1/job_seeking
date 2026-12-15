import type { ReactNode } from 'react'
import { cn } from 'cn'

/** A table-of-contents row: the label, a dotted leader, then the value (a count, a date, a page). */
export function Leader({
  children,
  value,
  className,
}: {
  children: ReactNode
  value: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex items-baseline gap-2 font-serif text-base text-ink', className)}>
      <span>{children}</span>
      <span aria-hidden className="mb-1 min-w-4 flex-1 border-b border-dotted border-soft" />
      <span className="tabular-nums text-soft">{value}</span>
    </div>
  )
}
