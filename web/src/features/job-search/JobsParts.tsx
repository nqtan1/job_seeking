import { ArrowDownWideNarrow, Building2, Plus, Zap } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { useMe } from '@/lib/me'
import { useT } from '@/i18n'
import { placesLabel } from '@/lib/regions'
import { type SearchParams, useEveryMorning } from './api'

type ListView = 'saved' | 'found'

/** "Search every morning": the ready-made job hunter flow when agents are on, else the radar.
 *  The current search (keywords + places) becomes the hunter's daily run. */
export function EveryMorning({ params }: { params?: SearchParams }) {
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
