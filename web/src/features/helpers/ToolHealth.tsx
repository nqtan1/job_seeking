import { useI18n, useT } from '@/i18n'
import { StatusBadge } from '@/components/StatusBadge'
import { useMe } from '@/lib/me'
import type { components } from '@/lib/api/schema'
import { relTime } from '@/lib/time'
import { cn } from 'cn'

type Health = components['schemas']['ToolHealthOut']

const TONE = { working: 'success', unavailable: 'danger', untried: 'neutral' } as const
const DOT = { working: 'bg-success', unavailable: 'bg-destructive', untried: 'bg-muted-foreground' }

/** The smallest health sign (flow canvas, "+ Add" menu): a coloured dot named for screen readers. */
export function ToolHealthDot({ health }: { health: Health | undefined }) {
  const t = useT()
  if (!health) return null
  const label = t(`helpers.tools.health.${health.state}`)
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('inline-block size-2 shrink-0 rounded-full', DOT[health.state])}
    />
  )
}

/** Is this tool working (ADR 0043 tool health): a badge, when it last worked or failed, and why
 *  it is down. "Not tried yet" says nothing worth a badge, so it shows nothing; the reason code is
 *  for admins only. `compact` (Studio overview) is one line: the badge, right-aligned. */
export function ToolHealth({ health, compact }: { health: Health | undefined; compact?: boolean }) {
  const t = useT()
  const { locale } = useI18n()
  const admin = useMe().data?.is_admin
  if (!health || health.state === 'untried') return null
  const why = health.reason ?? (health.state === 'unavailable' ? 'failing' : null)
  const times = (['last_ok', 'last_fail'] as const).flatMap((k) => {
    const at = health[k]
    return at ? [{ k, at }] : []
  })
  return (
    <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', compact && 'justify-end')}>
      <StatusBadge tone={TONE[health.state]}>
        {t(`helpers.tools.health.${health.state}`)}
      </StatusBadge>
      {!compact && why && health.state === 'unavailable' && (
        <span className="text-xs text-muted-foreground">
          {t(`helpers.tools.why.${why}`)}
          {admin && health.reason && <code className="ml-1">({health.reason})</code>}
        </span>
      )}
      {!compact &&
        times.map(({ k, at }) => (
          <span key={k} className="text-xs text-muted-foreground">
            {t(`helpers.tools.${k}`, { when: relTime(at, locale) })}
          </span>
        ))}
    </div>
  )
}
