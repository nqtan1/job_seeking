import { ArrowDownWideNarrow, Building2, Plus, Search, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useMe } from '@/lib/me'
import { useT } from '@/i18n'
import { useSearchState } from '@/lib/useSearchState'
import { placesLabel } from '@/lib/regions'
import { OFFERS_PAGE, type SearchParams, useEveryMorning } from './api'
import { SavedViews, type View as SavedView } from './SavedViews'

type ListView = 'saved' | 'found'

/** "Search every morning": the ready-made job hunter flow when agents are on, else the radar.
 *  The current search (keywords + places) becomes the hunter's daily run. */
function EveryMorning({ params }: { params?: SearchParams }) {
  const t = useT()
  const navigate = useNavigate()
  const helpers = !!useMe().data?.helpers_enabled
  const install = useEveryMorning()
  const label = (
    <>
      <Zap data-icon="inline-start" aria-hidden />
      {t('jobs.every_morning')}
    </>
  )
  if (!helpers)
    return (
      <Link to="/radar" className={buttonVariants({ variant: 'outline' })}>
        {label}
      </Link>
    )
  return (
    <>
      <Button
        variant="outline"
        loading={install.isPending}
        onClick={() =>
          install.mutate(
            {
              query: params?.query?.trim().slice(0, 200) || undefined,
              where: placesLabel(params?.department).slice(0, 100) || undefined,
            },
            { onSuccess: (f) => navigate(`/automations/${f.id}`) },
          )
        }
      >
        {label}
      </Button>
      <ErrorMessage error={install.error} />
    </>
  )
}

/** Saved offers | search results (the latter once something was searched). */
export function ListTabs(p: {
  view: ListView
  setView: (v: ListView) => void
  saved: number
  found?: number
}) {
  const t = useT()
  const tab = (v: ListView, label: string) => (
    <Button
      size="sm"
      variant={p.view === v ? 'outline' : 'ghost'}
      aria-pressed={p.view === v}
      onClick={() => p.setView(v)}
    >
      {label}
    </Button>
  )
  return (
    <div role="group" aria-label={t('jobs.lists')} className="flex gap-1">
      {tab('saved', t('jobs.tab_saved', { count: p.saved }))}
      {p.found !== undefined && tab('found', t('jobs.tab_found', { count: p.found }))}
    </div>
  )
}

const PRESSED = 'aria-pressed:bg-accent aria-pressed:text-primary'

/** "Group by company" and the sort order, two toggles at the end of the filter row. */
export function ListOptions(p: {
  grouped: boolean
  setGrouped: (g: boolean) => void
  sort: 'new' | 'fit'
  setSort: (s: 'new' | 'fit') => void
}) {
  const t = useT()
  return (
    <div className="ml-auto flex gap-1">
      <Button
        size="sm"
        variant="ghost"
        className={PRESSED}
        aria-pressed={p.grouped}
        onClick={() => p.setGrouped(!p.grouped)}
      >
        <Building2 data-icon="inline-start" aria-hidden />
        {t('jobs.group_company')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className={PRESSED}
        aria-pressed={p.sort === 'fit'}
        onClick={() => p.setSort(p.sort === 'fit' ? 'new' : 'fit')}
      >
        <ArrowDownWideNarrow data-icon="inline-start" aria-hidden />
        {p.sort === 'fit' ? t('jobs.newest_first') : t('jobs.best_first')}
      </Button>
    </div>
  )
}

/** The page's header actions: "Add an offer yourself" (the form opens in the side column), then
 *  "Search every morning". */
export function JobsActions(p: { params?: SearchParams; adding: boolean; onAdd: () => void }) {
  const t = useT()
  return (
    <>
      <Button aria-expanded={p.adding} onClick={p.onAdd}>
        <Plus data-icon="inline-start" aria-hidden />
        {t('jobs.add_own')}
      </Button>
      <EveryMorning params={p.params} />
    </>
  )
}

/** One slim row: the two lists, the count, saved views, group and sort. */
export function Toolbar(
  p: Parameters<typeof ListTabs>[0] &
    Parameters<typeof ListOptions>[0] & {
      count: number
      views: Parameters<typeof SavedViews>[0]['current']
      onApply: (v: SavedView) => void
    },
) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <ListTabs view={p.view} setView={p.setView} saved={p.saved} found={p.found} />
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {t('jobs.count', { count: p.count })}
      </p>
      <SavedViews current={p.views} onApply={p.onApply} />
      <ListOptions {...p} />
      {p.view === 'saved' && <OfferSearch />}
    </div>
  )
}

/** The one header line: title on the left, the two actions on the right. */
export function JobsHeader(p: Parameters<typeof JobsActions>[0]) {
  const t = useT()
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h1 className="t-display-m flex-1 text-balance">{t('nav.search')}</h1>
      <JobsActions {...p} />
    </header>
  )
}

/** Search the saved offers by title or company; the URL gets the text 300 ms after typing stops. */
export function OfferSearch() {
  const t = useT()
  const [{ q }, set] = useSearchState(['q'] as const)
  const [text, setText] = useState(q)
  useEffect(() => {
    const id = setTimeout(() => text !== q && set({ q: text.trim() }), 300)
    return () => clearTimeout(id)
  }, [text, q, set])
  return (
    <div className="relative max-w-sm">
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        className="pl-8"
        aria-label={t('jobs.search_saved')}
        placeholder={t('jobs.search_saved')}
        value={text}
        maxLength={100}
        onChange={(e) => setText(e.target.value)}
      />
    </div>
  )
}

/** "Showing X of N" and the button that brings the next page. */
export function ShowMore(p: {
  shown: number
  total: number
  loading: boolean
  onMore: () => void
}) {
  const t = useT()
  const left = p.total - p.shown
  return (
    <div className="flex flex-wrap items-center gap-3 pt-2">
      <p className="text-sm text-muted-foreground">
        {t('jobs.showing', { shown: p.shown, total: p.total })}
      </p>
      {left > 0 && (
        <Button variant="outline" size="sm" loading={p.loading} onClick={p.onMore}>
          {t('jobs.show_more', { count: Math.min(OFFERS_PAGE, left), left })}
        </Button>
      )}
    </div>
  )
}
