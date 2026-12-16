import { Briefcase } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { usePipeline } from '@/features/pipeline/api'
import { useRadarJobIds } from '@/features/radar/api'
import { useT } from '@/i18n'
import { usePageLook } from '@/lib/pageLook'
import { AddAd } from './AddAd'
import { AddOffer } from './AddOffer'
import { useAddJob, useJobs, useSearchJobs, type SearchParams } from './api'
import { OfferDetail } from './OfferDetail'
import { FilterChips, OfferList } from './OfferList'
import { JobsActions, ListOptions, ListTabs } from './JobsParts'
import { applyFilters, type Filters, fromHit, fromJob, type Offer } from './offers'
import { SavedViews, type View as SavedView } from './SavedViews'
import { SearchCard } from './SearchCard'

/** Saved jobs and, after a search, the search hits; a hit already saved shows as the saved job. */
function useOffers(params: SearchParams | undefined) {
  const jobs = useJobs()
  const search = useSearchJobs(params)
  const pipeline = usePipeline()
  const saved = (jobs.data ?? []).map((j) =>
    fromJob(
      j,
      pipeline.fit(j.id),
      pipeline.letters(j.id).length,
      pipeline.application(j.id)?.status,
    ),
  )
  const byExternal = new Map(
    saved.flatMap((o) => (o.job?.external_id ? [[o.job.external_id, o]] : [])),
  )
  const found = (search.data?.results ?? []).map((h) => byExternal.get(h.id) ?? fromHit(h))
  return { jobs, search, saved, found }
}

type View = 'saved' | 'found'

/** Offers | the selected offer, side by side on a wide screen, stacked on a phone. */
function Panes(p: {
  offers: Offer[]
  grouped: boolean
  current: Offer | undefined
  onSelect: (key: string | undefined) => void
  onClear?: () => void
  add: ReturnType<typeof useAddJob>
  onSaved: (key: string) => void
  /** Daybook: the add form, in place of the selected offer. */
  addForm: ReactNode
}) {
  const fromRadar = useRadarJobIds()
  return (
    <div className="flex flex-wrap items-start gap-5">
      <div className="min-w-0 flex-[1_1_22rem]">
        <OfferList
          offers={p.offers}
          grouped={p.grouped}
          selected={p.current?.key}
          onSelect={p.onSelect}
          fromRadar={fromRadar}
          onClear={p.onClear}
        />
      </div>
      <div className="min-w-0 flex-[1.5_1_28rem] lg:sticky lg:top-6">
        {p.addForm ||
          (p.current && (
            <OfferDetail
              offer={p.current}
              add={p.add}
              onSaved={p.onSaved}
              onDeleted={() => p.onSelect(undefined)}
            />
          ))}
      </div>
    </div>
  )
}

/** No saved job yet, or a search that found nothing. */
function NoOffers({ saved }: { saved: boolean }) {
  const t = useT()
  return saved ? (
    <EmptyState icon={Briefcase} title={t('jobs.empty_title')} description={t('jobs.empty_desc')} />
  ) : (
    <p className="text-sm text-muted-foreground">{t('jobs.no_offers')}</p>
  )
}

/** Job search (ADR 0048): search card, filter chips, offers | the selected offer. */
export function JobsPage() {
  const t = useT()
  const add = useAddJob()
  const [params, setParams] = useState<SearchParams>()
  const [view, setView] = useState<View>('saved')
  const [f, setF] = useState<Filters>({})
  const [sort, setSort] = useState<'new' | 'fit'>('new')
  const [grouped, setGrouped] = useState(false)
  const [applied, setApplied] = useState(0) // remounts the search card on a saved view
  const [sel, setSel] = useState<string>()
  const daybook = usePageLook() === 'daybook'
  const [adding, setAdding] = useState(false) // Daybook: the add form takes the side column
  const { jobs, search, saved, found } = useOffers(params)

  const base = view === 'found' ? found : saved
  const shown = applyFilters(base, f).sort((a, b) =>
    sort === 'fit' ? (b.fit?.score ?? -1) - (a.fit?.score ?? -1) : 0,
  )
  const current: Offer | undefined = shown.find((o) => o.key === sel) ?? shown[0]
  const filtered = Object.values(f).some((v) => v && v !== 'all')
  const pick = (key: string) => {
    setSel(key)
    setAdding(false)
    setView('saved') // a new or saved job lives in the saved list
  }
  const addForm = adding && <AddAd add={add} onAdded={pick} onClose={() => setAdding(false)} />
  const applyView = (v: SavedView) => {
    setF(v.f)
    setSel(undefined)
    if (v.params) setParams(v.params)
    setApplied(applied + 1)
    setView(v.params ? 'found' : 'saved')
  }

  return (
    <Page
      title={t('nav.search')}
      description={t('jobs.ws_desc')}
      actions={
        <JobsActions
          params={params}
          adding={daybook ? adding : undefined}
          onAdd={() => setAdding(!adding)}
        />
      }
    >
      <SearchCard
        key={applied}
        values={params}
        busy={search.isFetching}
        onSearch={(p) => {
          setParams({ ...p })
          setView('found')
          setSel(undefined)
        }}
      >
        {!daybook && <AddOffer add={add} onAdded={pick} />}
      </SearchCard>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <ListTabs
            view={view}
            setView={setView}
            saved={saved.length}
            found={params ? found.length : undefined}
          />
          <FilterChips offers={base} f={f} setF={setF} />
          <SavedViews current={{ params, f }} onApply={applyView} />
          <ListOptions grouped={grouped} setGrouped={setGrouped} sort={sort} setSort={setSort} />
        </div>
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {t('jobs.count', { count: shown.length })}
        </p>
        {view === 'found' && search.isError && <ErrorMessage error={search.error} />}
        {(view === 'saved' ? jobs.isPending : search.isPending) ? (
          <ListSkeleton />
        ) : view === 'saved' && jobs.isError ? (
          <ErrorMessage error={jobs.error} />
        ) : base.length === 0 ? (
          view === 'found' && search.isError ? null : (
            addForm || <NoOffers saved={view === 'saved'} />
          )
        ) : (
          <Panes
            offers={shown}
            grouped={grouped}
            current={current}
            onSelect={setSel}
            onClear={filtered ? () => setF({}) : undefined}
            add={add}
            onSaved={pick}
            addForm={addForm}
          />
        )}
      </div>
    </Page>
  )
}
