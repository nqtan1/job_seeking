import { lazy, Suspense } from 'react'
import { useMe } from '@/features/settings/api'
import { AppLayout } from './AppLayout'

const DaybookShell = lazy(() => import('./DaybookShell').then((m) => ({ default: m.DaybookShell })))

/** The old shell, or the Daybook one when `/me.daybook_ui` is on (loaded only then). */
export function Shell() {
  const on = useMe().data?.daybook_ui
  return on ? (
    <Suspense fallback={null}>
      <DaybookShell />
    </Suspense>
  ) : (
    <AppLayout />
  )
}
