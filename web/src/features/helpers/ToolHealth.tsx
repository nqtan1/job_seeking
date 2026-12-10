import { useI18n, useT } from '@/i18n'
import { StatusBadge } from '@/components/StatusBadge'
import type { components } from '@/lib/api/schema'
import { useMe } from '@/features/settings/api'
import { relTime } from '@/lib/time'

type Health = components['schemas']['ToolHealthOut']

const TONE = { working: 'success', unavailable: 'danger', untried: 'neutral' } as const

/** Is this tool working (ADR 0043 tool health): a badge, a plain reason and when it last worked
 *  or failed. The reason code is for admins only. */
export function ToolHealth({ health }: { health: Health | undefined }) {
  const t = useT()
  const { locale } = useI18n()
  const admin = useMe().data?.is_admin
  if (!health) return null
  const why = health.reason ?? (health.state === 'unavailable' ? 'failing' : health.state)
  return (
    <div className="flex flex-col items-end gap-1 text-right">
      <StatusBadge tone={TONE[health.state]}>
        {t(`helpers.tools.health.${health.state}`)}
      </StatusBadge>
      <p className="text-xs text-muted-foreground">
        {t(`helpers.tools.why.${why}`)}
        {admin && health.reason && <code className="ml-1">({health.reason})</code>}
      </p>
      {(['last_ok', 'last_fail'] as const).map(
        (k) =>
          health[k] && (
            <p key={k} className="text-xs text-muted-foreground">
              {t(`helpers.tools.${k}`, { when: relTime(health[k], locale) })}
            </p>
          ),
      )}
    </div>
  )
}
