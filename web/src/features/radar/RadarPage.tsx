import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { cn } from 'cn'
import { placesLabel } from '@/lib/regions'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { StepProgress } from '@/components/StepProgress'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { useProfile } from '@/features/candidate/api'
import { useTask } from '@/lib/api/tasks'
import {
  REFRESH_AFTER_RUN,
  useAiUse,
  useCreateSearch,
  useDeleteSearch,
  useRunSearch,
  useSearches,
  useToggleSearch,
  type Search,
} from './api'
import { ConsentBanner } from './Consent'
import { StatusBadge } from '@/components/StatusBadge'
import { Insights } from './Insights'
import { CARD, HEAD } from './format'
import { InProgress, NewMatches, Rejected } from './Matches'
import { RadarForm } from './RadarForm'
import { StatusStrip } from './StatusStrip'
import { Timeline } from './Timeline'

const MAX_SEARCHES = 3
const PAUSE_LABEL = {
  consent: 'radar.pause.consent',
  inactive: 'radar.pause.inactive',
  failures: 'radar.pause.failures',
} as const

function SearchCard({ search }: { search: Search }) {
  const t = useT()
  const run = useRunSearch()
  const task = useTask(run.data?.task_id)
  const del = useDeleteSearch()
  const toggle = useToggleSearch()
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const status = task.data?.status
  const running = run.isPending || status === 'queued'
  useEffect(() => {
    if (status === 'done' || status === 'failed')
      REFRESH_AFTER_RUN.forEach((queryKey) => qc.invalidateQueries({ queryKey }))
  }, [status, qc])
  return (
    <li className={cn(CARD, 'space-y-2')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 font-medium">
            {search.name}
            {search.paused_reason && (
              <StatusBadge tone="warning">
                {t('radar.paused', { reason: t(PAUSE_LABEL[search.paused_reason]) })}
              </StatusBadge>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {[search.query, placesLabel(search.department), search.contract_type]
              .filter(Boolean)
              .join(' · ')}{' '}
            · {t('radar.card.summary', { score: search.min_score, limit: search.daily_limit })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="pointer-coarse:size-5"
              checked={search.enabled}
              disabled={toggle.isPending}
              onChange={(e) => toggle.mutate({ id: search.id, enabled: e.target.checked })}
            />
            {t('radar.card.daily')}
          </label>
          <Button size="sm" loading={running} onClick={() => run.mutate(search.id)}>
            {running ? t('radar.card.searching') : t('radar.card.run_now')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label={t('radar.card.edit_aria', { name: search.name })}
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            {t('radar.card.edit')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label={t('radar.card.delete_aria', { name: search.name })}
            disabled={del.isPending}
            onClick={() => del.mutate(search.id)}
          >
            {t('radar.card.delete')}
          </Button>
        </div>
      </div>
      {editing && <RadarForm search={search} onDone={() => setEditing(false)} />}
      {running && (
        <StepProgress steps={[t('radar.card.step_search'), t('radar.card.step_score')]} />
      )}
      {run.isError && <ErrorMessage error={run.error} />}
      {status === 'failed' && (
        <p role="alert" className="text-sm text-destructive">
          {t('radar.card.failed')}
        </p>
      )}
    </li>
  )
}

/** Today's AI use against the daily cap: the radar pauses early so chat and letters still work. */
function AiUse() {
  const t = useT()
  const use = useAiUse()
  if (!use.data) return null
  return (
    <p className="text-xs text-muted-foreground">
      {t('radar.ai_use', {
        used: use.data.used,
        quota: use.data.quota,
        stops: use.data.radar_stops_at,
      })}
    </p>
  )
}

function HowItWorks({ open }: { open: boolean }) {
  const t = useT()
  return (
    <details open={open} className={cn(CARD, 'text-sm')}>
      <summary className="cursor-pointer font-medium">{t('radar.how.title')}</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
        {([1, 2, 3, 4] as const).map((n) => (
          <li key={n}>{t(`radar.how.${n}`)}</li>
        ))}
      </ol>
    </details>
  )
}

/** A one-click first radar from the user's own CV. */
function Starter() {
  const t = useT()
  const profile = useProfile()
  const create = useCreateSearch()
  const title = profile.data?.data.experiences?.[0]?.job_title
  if (!title) return null
  const [starterA, starterB] = t('radar.starter', { title: '\u0001' }).split('\u0001')
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
      <p className="text-sm">
        {starterA}
        <strong>{title}</strong>
        {starterB}
      </p>
      <Button
        size="sm"
        disabled={create.isPending}
        onClick={() =>
          create.mutate({ name: title, query: title, min_score: 70, daily_limit: 5, enabled: true })
        }
      >
        {t('radar.starter_btn')}
      </Button>
      {create.isError && <ErrorMessage error={create.error} />}
    </div>
  )
}

export function RadarPage() {
  const t = useT()
  const searches = useSearches()
  const count = searches.data?.length ?? 0
  const minScore = searches.data?.[0]?.min_score
  return (
    <Page title={t('radar.page.title')} description={t('radar.page.description')} wide>
      <ConsentBanner />
      <StatusStrip />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_34rem] flex-col gap-8">
          {count > 0 && (
            <section aria-labelledby="matches-h" className="space-y-3">
              <h2 id="matches-h" className={HEAD}>
                {t('radar.page.new_matches')}
              </h2>
              <NewMatches />
            </section>
          )}
          {count > 0 && <InProgress />}
          <Radars searches={searches} />
          {count > 0 && <Rejected minScore={minScore} />}
        </div>
        <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-4">
          {count > 0 && <Insights />}
          <Timeline />
          <AiUse />
          <HowItWorks open={count === 0 && !searches.isPending} />
        </div>
      </div>
    </Page>
  )
}

/** The user's radars (up to three): add one, or run, pause, edit and delete each. */
function Radars({ searches }: { searches: ReturnType<typeof useSearches> }) {
  const t = useT()
  const [adding, setAdding] = useState(false)
  const count = searches.data?.length ?? 0
  return (
    <section aria-labelledby="radars-h" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="radars-h" className={HEAD}>
          {t('radar.page.your_radars')}
        </h2>
        {count < MAX_SEARCHES && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={adding}
            onClick={() => setAdding(!adding)}
          >
            {adding ? t('radar.page.close') : t('radar.page.new_radar')}
          </Button>
        )}
      </div>
      {count === 0 && !searches.isPending && <Starter />}
      {adding && (
        <div className={cn(CARD, 'space-y-3')}>
          <h3 className="font-semibold">{t('radar.page.new_radar')}</h3>
          <RadarForm onDone={() => setAdding(false)} />
        </div>
      )}
      {searches.isPending && <ListSkeleton rows={1} />}
      {searches.isError && <ErrorMessage error={searches.error} />}
      <ul className="space-y-3">
        {searches.data?.map((s) => (
          <SearchCard key={s.id} search={s} />
        ))}
      </ul>
    </section>
  )
}
