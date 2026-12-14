import { CountBadge } from '@/components/CountBadge'
import { useT } from '@/i18n'
import { useRadarStatus } from './api'

/** New matches, shown beside "Jobs" and "Radar" so the user sees them without opening it. */
export function RadarBadge({ collapsed }: { collapsed?: boolean }) {
  const t = useT()
  const count = useRadarStatus().data?.new_matches ?? 0
  return <CountBadge count={count} label={t('radar.s.matches', { count })} collapsed={collapsed} />
}
