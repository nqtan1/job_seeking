import { ArrowDownWideNarrow, Building2, Plus, Wrench, Zap } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { useMe } from '@/features/settings/api'
import { SCREENS } from '@/features/tools/screens'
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

/** The career pages this place holds (tracker, CV...), kept one click away in the header. */
export function CareerLinks() {
  const t = useT()
  const helpers = !!useMe().data?.helpers_enabled
  const link = buttonVariants({ variant: 'ghost', size: 'sm' })
  return (
    <section aria-labelledby="career-h" className="flex flex-wrap items-center gap-1">
      <h2 id="career-h" className="sr-only">
        {t('tools.pack.career')}
      </h2>
      {SCREENS.map((s) => (
        <Link key={s.to} to={s.to} className={link}>
          <s.icon data-icon="inline-start" aria-hidden />
          {t(s.label)}
          <span className="sr-only">: {t(s.desc)}</span>
        </Link>
      ))}
      {helpers && (
        <Link to="/agent-tools" className={link}>
          <Wrench data-icon="inline-start" aria-hidden />
          {t('jobs.all_tools')}
        </Link>
      )}
    </section>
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

/** The page's header actions: "Add an offer yourself" with Daybook (`adding` set; the form opens in the
 *  side column), else the career links; then "Search every morning". */
export function JobsActions(p: { params?: SearchParams; adding?: boolean; onAdd: () => void }) {
  const t = useT()
  return (
    <>
      {p.adding === undefined ? (
        <CareerLinks />
      ) : (
        <Button aria-expanded={p.adding} onClick={p.onAdd}>
          <Plus data-icon="inline-start" aria-hidden />
          {t('jobs.add_own')}
        </Button>
      )}
      <EveryMorning params={p.params} />
    </>
  )
}
