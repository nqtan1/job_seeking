import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from 'cn'

/** "Nothing here yet": what will land here and, when there is one, the action to start.
 *  `compact` drops the dashed frame and most padding, for use inside a Panel. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact,
}: {
  icon: LucideIcon
  title: string
  description?: string
  action?: ReactNode
  compact?: boolean
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-2 text-center',
        compact ? 'px-4 py-6' : 'rounded-2xl border border-dashed bg-card/50 px-6 py-12',
      )}
    >
      <div className="grid size-11 place-items-center rounded-xl bg-accent text-primary">
        <Icon className="size-5" aria-hidden />
      </div>
      <p className="text-base font-semibold">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
