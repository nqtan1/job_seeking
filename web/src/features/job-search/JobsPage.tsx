import { ArrowLeft, Briefcase } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useSearchState } from '@/lib/useSearchState'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { usePipeline } from '@/features/pipeline/api'
import { useRadarJobIds } from '@/features/radar/api'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { AddAd } from './AddAd'
import { useAddJob, useJobPages, useSearchJobs, type SearchParams } from './api'
import { OfferDetail } from './OfferDetail'
import { FilterChips, OfferList } from './OfferList'
import { JobsHeader, ShowMore, Toolbar } from './JobsParts'
import { applyFilters, type Filters, sorted, fromHit, fromJob, type Offer } from './offers'
import { type View as SavedView } from './SavedViews'
import { SearchCard } from './SearchCard'

/** Saved jobs and, after a search, the search hits; a hit already saved shows as the saved job. */
function useOffers(params: SearchParams | undefined) {
  const [{ q }] = useSearchState(['q'] as const)
  const jobs = useJobPages(q)
  const search = useSearchJobs(params)
  const pipeline = usePipeline()
  const total = jobs.data?.pages[0]?.total ?? 0
  const saved = (jobs.data?.pages.flatMap((p) => p.jobs) ?? []).map((j) =>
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
  return { jobs, search, saved, found, total, q }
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
  /** Phone: show the detail instead of the list; `onBack` returns to the list. */
  detail: boolean
  onBack: () => void
  /** Under the saved list: "Showing X of N" and the next page. */
  more?: ReactNode
}) {
  const t = useT()
  const fromRadar = useRadarJobIds()
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(20rem,2fr)_3fr]">
      <div className={cn('min-w-0', p.detail && 'hidden lg:block')}>
        <OfferList
          offers={p.offers}
          grouped={p.grouped}
          selected={p.current?.key}
          onSelect={p.onSelect}
          fromRadar={fromRadar}
          onClear={p.onClear}
        />
        {p.more}
      </div>
      <div className={cn('min-w-0 space-y-3', !p.detail && 'hidden lg:block')}>
        <Button variant="ghost" size="sm" className="lg:hidden" onClick={p.onBack}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          {t('jobs.back_list')}
        </Button>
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

/** "Showing X of N" under the saved list, with the button for the next page. */
function SavedMore({ jobs }: { jobs: ReturnType<typeof useJobPages> }) {
  const pages = jobs.data?.pages ?? []
  return (
    <ShowMore
      shown={pages.reduce((n, p) => n + p.jobs.length, 0)}
      total={pages[0]?.total ?? 0}
      loading={jobs.isFetchingNextPage}
      onMore={() => void jobs.fetchNextPage()}
    />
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
  const add = useAddJob()
  const [params, setParams] = useState<SearchParams>()
  const [view, setView] = useState<View>('saved')
  const [f, setF] = useState<Filters>({})
  const [sort, setSort] = useState<'new' | 'fit'>('new')
  const [grouped, setGrouped] = useState(false)
  const [applied, setApplied] = useState(0) // remounts the search card on a saved view
  const [sel, setSel] = useState<string>()
  const [adding, setAdding] = useState(false) // the add form takes the side column
  const [detail, setDetail] = useState(false) // phone: detail instead of list
  const { jobs, search, saved, found, total, q } = useOffers(params)
  const base = view === 'found' ? found : saved
  const shown = sorted(applyFilters(base, f), sort)
  const current: Offer | undefined = shown.find((o) => o.key === sel) ?? shown[0]
  const filtered = Object.values(f).some((v) => v && v !== 'all')
  const pick = (key: string) => {
    setSel(key)
    setAdding(false)
    setDetail(true)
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
    <div className="space-y-4">
      <JobsHeader
        params={params}
        adding={adding}
        onAdd={() => {
          setAdding(!adding)
          setDetail(!adding)
        }}
      />
      <SearchCard
        key={applied}
        values={params}
        busy={search.isFetching}
        onSearch={(p) => {
          setParams({ ...p })
          setView('found')
          setSel(undefined)
          setDetail(false)
        }}
      />
      <div className="space-y-3">
        <Toolbar
          view={view}
          setView={setView}
          saved={total}
          found={params ? found.length : undefined}
          count={shown.length}
          views={{ params, f }}
          onApply={applyView}
          grouped={grouped}
          setGrouped={setGrouped}
          sort={sort}
          setSort={setSort}
        />
        <FilterChips offers={base} f={f} setF={setF} />
        {view === 'found' && search.isError && <ErrorMessage error={search.error} />}
        {(view === 'saved' ? jobs.isPending : search.isPending) ? (
          <ListSkeleton />
        ) : view === 'saved' && jobs.isError ? (
          <ErrorMessage error={jobs.error} />
        ) : base.length === 0 ? (
          view === 'found' && search.isError ? null : (
            addForm || <NoOffers saved={view === 'saved' && !q} />
          )
        ) : (
          <Panes
            offers={shown}
            grouped={grouped}
            current={current}
            onSelect={(k) => {
              setSel(k)
              setDetail(k !== undefined)
            }}
            onClear={filtered ? () => setF({}) : undefined}
            add={add}
            onSaved={pick}
            addForm={addForm}
            more={view === 'saved' && <SavedMore jobs={jobs} />}
            detail={detail}
            onBack={() => {
              setDetail(false)
              setAdding(false)
            }}
          />
        )}
      </div>
    </div>
  )
}
