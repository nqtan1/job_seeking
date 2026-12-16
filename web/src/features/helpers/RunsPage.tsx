import { History, Play } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { type Key, useI18n } from '@/i18n'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { ProgressBar } from '@/components/ProgressBar'
import { Spinner } from '@/components/Spinner'
import { Button, buttonVariants } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { Label } from '@/components/ui/label'
import { isLive } from '@/lib/flowRun'
import { type RunListItem, type RunSummary, useAllRuns, useFlows, useRerun } from './api'
import { relTime, when } from '@/lib/time'
import { PANEL } from '@/lib/ui'
import { seconds } from './lib'
import { useErrText } from './playback'
import { ErrorWithHint, RunStatusBadge } from './ui'
import { cn } from 'cn'

const FILTERS = ['all', 'running', 'waiting', 'done', 'failed', 'cancelled'] as const
type Filter = (typeof FILTERS)[number]

const TRIGGER = {
  schedule: 'helpers.pages.runs.by_schedule',
  flow: 'helpers.pages.runs.by_flow',
} as const satisfies Record<string, Key>

/** What the run is at: a bar and the step in progress while live, the reason and what to do when
 *  it failed, nothing more when it ended well. */
function RunState({ run }: { run: RunListItem }) {
  const { t, locale } = useI18n()
  const errText = useErrText()
  if (run.status === 'failed')
    return (
      <div className="space-y-2 rounded-xl bg-destructive/10 px-3 py-2.5">
        <ErrorWithHint code={run.error_code} message={errText(run.error_code)} />
        <Link
          to={`/automations/runs/${run.id}`}
          className="inline-block text-sm font-medium text-primary hover:underline"
        >
          {t('helpers.pages.runs.open_live')}
        </Link>
      </div>
    )
  if (run.status === 'cancelled')
    return <p className="text-sm text-muted-foreground">{errText(run.error_code ?? 'cancelled')}</p>
  if (run.status === 'waiting' && run.awaiting_review)
    return (
      <Link
        to={`/automations/runs/${run.id}`}
        className="inline-block text-sm font-medium text-primary hover:underline"
      >
        {t('helpers.review.open')}
      </Link>
    )
  if (run.status === 'waiting')
    return (
      <p className="text-sm text-muted-foreground">
        {t('helpers.run.waiting_until', { time: when(run.wake_at, locale) })}
      </p>
    )
  if (!isLive(run.status)) return null
  const total = run.total_steps
  const n = Math.min(run.done_steps + 1, total)
  return (
    <div className="space-y-1.5">
      <ProgressBar
        label={t('helpers.monitor.progress')}
        value={total ? (run.done_steps / total) * 100 : undefined}
      />
      <p className="text-sm text-muted-foreground">
        {[
          total > 0 && t('helpers.monitor.step_of', { n, total }),
          run.current_step ?? t(`helpers.run.status.${run.status}`),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  )
}

/** One run as a row of the list: name and when, its status, Run again; under it, what it is at. */
function RunRow({ run }: { run: RunListItem }) {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const again = useRerun()
  const took = run.finished_at
    ? new Date(run.finished_at).getTime() - new Date(run.created_at).getTime()
    : null
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1 basis-48 space-y-0.5">
        <h3 className="truncate font-medium">
          <Link
            to={`/automations/runs/${run.id}`}
            aria-label={t('helpers.pages.runs.open', { name: run.flow_name })}
            className="rounded outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {run.flow_name}
          </Link>
        </h3>
        <p className="flex flex-wrap gap-x-1.5 text-sm text-muted-foreground tabular-nums">
          <time dateTime={run.created_at} title={new Date(run.created_at).toLocaleString(locale)}>
            {relTime(run.created_at, locale)}
          </time>
          {took !== null && (
            <span>· {t('helpers.ui.took', { time: seconds(Math.max(took, 0)) })}</span>
          )}
          {run.trigger !== 'manual' && <span>· {t(TRIGGER[run.trigger])}</span>}
        </p>
      </div>
      <RunStatusBadge status={run.status} />
      <Button
        variant="ghost"
        size="sm"
        disabled={again.isPending || isLive(run.status)}
        aria-label={`${t('helpers.live.again')}: ${run.flow_name}`}
        onClick={() =>
          again.mutate(run.id, { onSuccess: (r) => navigate(`/automations/runs/${r.id}`) })
        }
      >
        {again.isPending ? <Spinner /> : <Play data-icon="inline-start" />}
        {t('helpers.live.again')}
      </Button>
      <div className="basis-full space-y-2 empty:hidden">
        <RunState run={run} />
        <ErrorMessage error={again.error} />
      </div>
    </li>
  )
}

/** The "Runs" tab: everything that ran, newest first, with simple filters. */
export function RunsTab() {
  const { t } = useI18n()
  const [filter, setFilter] = useState<Filter>('all')
  const [flowId, setFlowId] = useState('')
  const flows = useFlows()
  const runs = useAllRuns({
    status: filter === 'all' ? undefined : (filter as RunSummary['status']),
    flowId: flowId || undefined,
  })
  const rows = runs.data?.pages.flat() ?? []
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label={t('helpers.pages.runs.list')}
          className="flex max-w-full flex-wrap gap-0.5 rounded-xl bg-muted p-0.5"
        >
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className="h-8 shrink-0 rounded-lg px-3 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm pointer-coarse:h-11"
            >
              {f === 'all' ? t('helpers.pages.runs.all') : t(`helpers.run.status.${f}`)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <Label htmlFor="runs-flow" className="text-muted-foreground">
            {t('helpers.pages.runs.flow')}
          </Label>
          <NativeSelect id="runs-flow" value={flowId} onChange={(e) => setFlowId(e.target.value)}>
            <option value="">{t('helpers.pages.runs.all')}</option>
            {(flows.data ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      {runs.isPending ? (
        <ListSkeleton />
      ) : runs.error ? (
        <ErrorMessage error={runs.error} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={History}
          title={t(
            filter === 'all' && !flowId
              ? 'helpers.pages.runs.empty'
              : 'helpers.pages.runs.empty_filtered',
          )}
          action={
            <Link to="/automations" className={buttonVariants({ variant: 'outline' })}>
              {t('helpers.pages.runs.go')}
            </Link>
          }
        />
      ) : (
        <>
          <ul aria-label={t('helpers.pages.runs.list')} className={cn(PANEL, 'divide-y p-0')}>
            {rows.map((r) => (
              <RunRow key={r.id} run={r} />
            ))}
          </ul>
          {runs.hasNextPage && (
            <div className="flex justify-center">
              <Button
                variant="outline"
                disabled={runs.isFetchingNextPage}
                onClick={() => runs.fetchNextPage()}
              >
                {runs.isFetchingNextPage && <Spinner />}
                {t('helpers.pages.runs.more')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
