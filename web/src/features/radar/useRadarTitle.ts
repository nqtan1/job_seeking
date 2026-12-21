import { APP_NAME } from '@/lib/brand'
import { useEffect } from 'react'
import { tNow, useI18n } from '@/i18n'
import { useRadarStatus } from './api'

/** "(3) Assistant" in the browser tab while there are new matches or things waiting in the Inbox. */
export function useRadarTitle(inbox = 0) {
  const { lang } = useI18n()
  const count = (useRadarStatus().data?.new_matches ?? 0) + inbox
  useEffect(() => {
    document.title = count > 0 ? tNow('radar.tab_title', { count }) : APP_NAME
  }, [count, lang])
}
