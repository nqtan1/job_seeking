import { Settings2 } from 'lucide-react'
import { useState } from 'react'
import { Navigate, useParams } from 'react-router'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { SCROLL, Split, Workspace } from '@/components/Workspace'
import { useMe } from '@/lib/me'
import { cn } from 'cn'
import { Entry } from './Entry'
import { useDiaryText } from './messages'
import { Now } from './Now'
import { PageList } from './PageList'
import { SettingsPanel } from './SettingsPanel'

/** `/diary` and `/diary/:id` (ADR 0077): the current period and the written pages on the left, the
 *  chosen page on the right. A phone shows one of the two. */
export function DiaryPage() {
  const me = useMe()
  if (me.isPending) return <ListSkeleton rows={4} />
  return me.data?.diary_enabled ? <Board /> : <Navigate to="/" replace />
}

function Board() {
  const t = useDiaryText()
  const { id } = useParams()
  const [settings, setSettings] = useState(false)
  return (
    <Workspace className="gap-6">
      <header className="flex shrink-0 flex-wrap items-end gap-3">
        <div className="min-w-0 flex-[1_1_20rem]">
          <Kicker>{t('diary.title')}</Kicker>
          <h1 className="t-display-m">{t('diary.title')}</h1>
          <p className="t-note">{t('diary.lead')}</p>
        </div>
        <Button variant="ghost" onClick={() => setSettings(true)}>
          <Settings2 data-icon="inline-start" />
          {t('diary.settings')}
        </Button>
      </header>
      <Rule kind="double" className="shrink-0" />
      <Split cols="lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className={cn(SCROLL, 'relative space-y-6 lg:pr-2', id && 'max-lg:hidden')}>
          <Now />
          <PageList here={id} />
        </div>
        <div className={cn(SCROLL, 'relative lg:pr-2', !id && 'max-lg:hidden')}>
          {id ? <Entry key={id} id={id} /> : <p className="t-note">{t('diary.pick')}</p>}
        </div>
      </Split>
      <SettingsPanel open={settings} onClose={() => setSettings(false)} />
    </Workspace>
  )
}
