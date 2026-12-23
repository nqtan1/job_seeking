import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { cn } from 'cn'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { Activity, HowItWorks } from './Activity'
import { useSearches, type Search } from './api'
import { ConsentBanner } from './Consent'
import { OfferDetail, OfferList } from './Matches'
import { useOfferActions, useOffers } from './offers'
import { FirstRadar, RadarEditor, RadarRow } from './Radars'
import { StatusStrip } from './StatusStrip'

const MAX_SEARCHES = 3

/** What the side pane holds; nothing chosen = the first offer (on a phone: the list). */
type Pane = { show: 'offer' | 'edit'; id: string } | { show: 'new' | 'activity' } | undefined

/** The offers on the left; the chosen offer, a radar's form or the activity on the right. */
function Workspace({
  searches,
  pane,
  setPane,
}: {
  searches: Search[]
  pane: Pane
  setPane: (p: Pane) => void
}) {
  const t = useT()
  const offers = useOffers()
  const close = () => setPane(undefined)
  const actions = useOfferActions(close)
  if (offers.error) return <ErrorMessage error={offers.error} />
  if (offers.isPending) return <ListSkeleton rows={3} />
  const all = [...offers.fresh, ...offers.kept, ...offers.skipped]
  const picked = pane?.show === 'offer' ? all.find((r) => r.id === pane.id) : undefined
  const current = picked ?? offers.fresh[0] ?? offers.kept[0]
  const edited = pane?.show === 'edit' ? searches.find((s) => s.id === pane.id) : undefined
  return (
    <div className="grid gap-6 pane:min-h-64 pane:flex-1 lg:grid-cols-[minmax(18rem,2fr)_3fr] pane:grid-rows-[minmax(0,1fr)]">
      <div className={cn('min-w-0 pane:overflow-y-auto lg:pr-2', pane && 'hidden lg:block')}>
        <OfferList
          {...offers}
          selected={!pane || pane.show === 'offer' ? current?.id : undefined}
          onSelect={(id) => setPane({ show: 'offer', id })}
        />
      </div>
      <div
        className={cn(
          'min-w-0 space-y-3 pane:overflow-y-auto lg:border-l lg:border-rule lg:pl-6',
          !pane && 'hidden lg:block',
        )}
      >
        <Button variant="ghost" size="sm" className="lg:hidden" onClick={close}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t('jobs.back_list')}
        </Button>
        {pane?.show === 'activity' ? (
          <Activity />
        ) : pane?.show === 'new' ? (
          <RadarEditor key="new" onDone={close} />
        ) : edited ? (
          <RadarEditor key={edited.id} search={edited} onDone={close} />
        ) : (
          current && <OfferDetail r={current} actions={actions} />
        )}
      </div>
    </div>
  )
}

/** The job radar on one screen: its state, the radars, every offer and the chosen one. */
export function RadarPage() {
  const t = useT()
  const searches = useSearches()
  const [pane, setPane] = useState<Pane>()
  const list = searches.data ?? []
  const toggle = (show: 'new' | 'activity') => setPane(pane?.show === show ? undefined : { show })
  return (
    <div className="flex flex-col gap-4 pane:h-full pane:min-h-0">
      <header className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_20rem]">
          <h1 className="t-display-m text-balance">{t('radar.page.title')}</h1>
          {list.length === 0 && (
            <p className="t-note max-w-[70ch]">{t('radar.page.description')}</p>
          )}
          <StatusStrip />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {list.length > 0 && (
            <Button
              variant="ghost"
              aria-expanded={pane?.show === 'activity'}
              onClick={() => toggle('activity')}
            >
              {t('radar.page.activity')}
            </Button>
          )}
          {searches.isSuccess && list.length < MAX_SEARCHES && (
            <Button
              variant="outline"
              aria-expanded={pane?.show === 'new'}
              onClick={() => toggle('new')}
            >
              {t('radar.page.new_radar')}
            </Button>
          )}
        </div>
      </header>
      <ConsentBanner />
      {searches.isPending && <ListSkeleton rows={3} />}
      {searches.isError && <ErrorMessage error={searches.error} />}
      {searches.isSuccess && list.length === 0 && (
        <>
          {pane?.show === 'new' ? (
            <RadarEditor onDone={() => setPane(undefined)} />
          ) : (
            <FirstRadar />
          )}
          <HowItWorks />
        </>
      )}
      {list.length > 0 && (
        <>
          <ul
            aria-label={t('radar.page.your_radars')}
            className={cn('shrink-0 border-t', pane && 'hidden lg:block')}
          >
            {list.map((s) => {
              const editing = pane?.show === 'edit' && pane.id === s.id
              return (
                <RadarRow
                  key={s.id}
                  search={s}
                  editing={editing}
                  onEdit={() => setPane(editing ? undefined : { show: 'edit', id: s.id })}
                />
              )
            })}
          </ul>
          <Workspace searches={list} pane={pane} setPane={setPane} />
        </>
      )}
    </div>
  )
}
