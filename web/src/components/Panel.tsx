import type { LucideIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { Link } from 'react-router'
import { LIFT, PANEL, PANEL_SOFT } from '@/lib/ui'
import { cn } from 'cn'

const Chip = ({ icon: Icon }: { icon: LucideIcon }) => (
  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
    <Icon className="size-4" aria-hidden />
  </span>
)

/** The app's content surface: an optional titled header (icon, description, a "see all" link in the
 *  corner), then the body. A titled panel is a landmark named by its title. */
export function Panel({
  title,
  description,
  more,
  icon,
  tone = 'default',
  as: Tag = 'section',
  className,
  children,
}: {
  title?: string
  description?: ReactNode
  /** Right of the title: a link or a small button. */
  more?: ReactNode
  icon?: LucideIcon
  tone?: 'default' | 'soft'
  as?: 'section' | 'div' | 'aside' | 'article' | 'li'
  className?: string
  children?: ReactNode
}) {
  const id = useId()
  return (
    <Tag
      aria-labelledby={title ? id : undefined}
      className={cn(tone === 'soft' ? PANEL_SOFT : PANEL, className)}
    >
      {title && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            {icon && <Chip icon={icon} />}
            <div className="min-w-0">
              <h2 id={id} className="text-base font-semibold">
                {title}
              </h2>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </div>
          </div>
          {more}
        </div>
      )}
      {children && <div className={cn(title && 'mt-3', 'space-y-3')}>{children}</div>}
    </Tag>
  )
}

/** A key number: big value, label under it, optional icon chip; with `to` the whole card is a link. */
export function Stat({
  value,
  label,
  icon,
  to,
}: {
  value: ReactNode
  label: string
  icon?: LucideIcon
  to?: string
}) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums">{value}</span>
        {icon && <Chip icon={icon} />}
      </span>
      <span className="mt-1 block text-sm text-muted-foreground">{label}</span>
    </>
  )
  const cls = cn(PANEL, 'block p-4')
  return to ? (
    <Link to={to} className={cn(cls, LIFT)}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  )
}
