import { Page } from '@/components/Page'
import { RunsTab } from '@/features/helpers/RunsPage'
import { useT } from '@/i18n'

/** Every run, promoted from the Flows page's history tab (which keeps working). */
export function ActivityPage() {
  const t = useT()
  return (
    <Page title={t('nav.activity')} description={t('nav.activity_desc')}>
      <RunsTab />
    </Page>
  )
}
