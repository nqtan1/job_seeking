import { useMe } from '@/features/settings/api'
import { DaybookToday } from './Daybook'
import { TodayPage } from './TodayPage'

/** `/`: the Daybook Today board with `/me.daybook_ui`, else the old Home. */
export function HomeRoute() {
  const me = useMe()
  if (me.isPending) return null
  return me.data?.daybook_ui ? <DaybookToday /> : <TodayPage />
}
