import { cn } from 'cn'

/** A count beside a menu row (a dot when the sidebar is collapsed); nothing at zero. */
export function CountBadge({
  count,
  label,
  collapsed,
}: {
  count: number
  label: string
  collapsed?: boolean
}) {
  if (count === 0) return null
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        'bg-primary',
        collapsed
          ? 'size-2 rounded-full'
          : 'ml-auto rounded-full px-1.5 text-xs font-medium text-primary-foreground tabular-nums',
      )}
    >
      {!collapsed && count}
    </span>
  )
}
