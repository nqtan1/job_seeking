import { Ban, Clock, ExternalLink, Play, RotateCcw, Timer, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useI18n, useT } from '@/i18n'
import { Spinner } from '@/components/Spinner'
import { type Run, isLive, useCancelRun, useFlowRuns, useRerun, useResumeRun } from './api'
import { relTime, when } from '@/lib/time'
import { seconds } from './lib'
import { RunStatusBadge } from './ui'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { useErrText } from './playback'
import type { AvatarSpec, Mood } from './avatar'
import { type Graph, orderOf } from './graph'
import { durationMs } from './monitor'
import { Trace } from './RunTrace'

function Stat({
  icon: Icon,
  children,
  title,
}: {
  icon: typeof Clock
  children: ReactNode
  title?: string
}) {
  return (
    <span title={title} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
      <Icon className="size-4 shrink-0" aria-hidden />
      {children}
    </span>
  )
}

/** What happened, at a glance: status, when, how long, how far, and what it cost. */
export function RunSummary({
  run,
  live,
  actions,
}: {
  run: Run
  live: boolean
  actions: ReactNode
}) {
  const { t, locale } = useI18n()
  const took = durationMs(run)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex items-center gap-2">
        <RunStatusBadge status={run.status} />
        {live && <Spinner />}
      </div>
      <Stat icon={Clock} title={new Date(run.created_at).toLocaleString(locale)}>
        {relTime(run.created_at, locale)}
      </Stat>
      {took !== null && (
        <Stat icon={Timer}>{t('helpers.ui.took', { time: seconds(Math.max(took, 0)) })}</Stat>
      )}
      <span className="flex-1" />
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  )
}

/** The last runs of a flow, so a result can be found again after leaving its run page. */
export function RecentRuns({ flowId }: { flowId: string }) {
  const { t, locale } = useI18n()
  const runs = useFlowRuns(flowId).data
  if (!runs?.length) return null
  return (
    <section aria-label={t('helpers.pages.runs.list')} className="space-y-2 rounded-xl border p-4">
      <h2 className="font-semibold">{t('helpers.pages.runs.list')}</h2>
      <ul className="divide-y">
        {runs.slice(0, 5).map((r) => (
          <li key={r.id}>
            <Link
              to={`/automations/runs/${r.id}`}
              className="flex items-center justify-between gap-3 rounded py-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <RunStatusBadge status={r.status} />
              <span className="text-muted-foreground">{relTime(r.created_at, locale)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Milliseconds since `since`, refreshed every second while `live`; stops at `until` when given. */
function useElapsed(since: string, until: string | null | undefined, live: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!live) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [live])
  const end = live || !until ? now : new Date(until).getTime()
  return Math.max(Math.floor((end - new Date(since).getTime()) / 1000) * 1000, 0)
}

function LiveHeader({ run, live, elapsed }: { run: Run; live: boolean; elapsed: number }) {
  const { t, locale } = useI18n()
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-semibold tracking-tight">{t('helpers.live.title')}</h2>
        <RunStatusBadge status={run.status} />
        {live && <Spinner />}
        <span className="text-sm text-muted-foreground tabular-nums">
          {t(live ? 'helpers.live.elapsed' : 'helpers.ui.took', { time: seconds(elapsed) })}
        </span>
      </div>
      <div role="status" className="sr-only">
        {t(`helpers.run.status.${run.status}`)}
      </div>
      {run.status === 'waiting' && (
        <p className="text-sm text-muted-foreground">
          {t('helpers.run.waiting_until', { time: when(run.wake_at, locale) })}
        </p>
      )}
    </>
  )
}

function LiveActions({
  run,
  live,
  stepFailed,
  cancel,
  rerun,
  resume,
  onFollow,
  onClose,
}: {
  run: Run
  live: boolean
  stepFailed: boolean
  cancel: ReturnType<typeof useCancelRun>
  rerun: ReturnType<typeof useRerun>
  resume: ReturnType<typeof useResumeRun>
  onFollow: (runId: string) => void
  onClose: () => void
}) {
  const t = useT()
  return (
    <div className="flex flex-wrap gap-2">
      {live && (
        <Button
          variant="outline"
          size="sm"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate(run.id)}
        >
          <Ban data-icon="inline-start" />
          {t('helpers.run.cancel')}
        </Button>
      )}
      {run.status === 'failed' && !stepFailed && (
        <Button size="sm" disabled={resume.isPending} onClick={() => resume.mutate(run.id)}>
          {resume.isPending ? <Spinner /> : <RotateCcw data-icon="inline-start" />}
          {t('helpers.run.resume')}
        </Button>
      )}
      {!live && (
        <Button
          size="sm"
          variant={run.status === 'done' ? 'default' : 'outline'}
          disabled={rerun.isPending}
          onClick={() => rerun.mutate(run.id, { onSuccess: (r) => onFollow(r.id) })}
        >
          {rerun.isPending ? <Spinner /> : <Play data-icon="inline-start" />}
          {t('helpers.live.again')}
        </Button>
      )}
      <Link
        to={`/automations/runs/${run.id}`}
        className="inline-flex h-7 items-center gap-1 rounded-lg border bg-background px-2.5 text-sm font-medium hover:bg-muted pointer-coarse:h-11"
      >
        <ExternalLink className="size-3.5" aria-hidden />
        {t('helpers.live.full')}
      </Link>
      <Button variant="ghost" size="sm" onClick={onClose}>
        <X data-icon="inline-start" />
        {t('helpers.live.close')}
      </Button>
    </div>
  )
}

/**
 * A run followed in place (the flow editor): status and timer, the steps as they start, the
 * answer with Copy, and what to do next. The status line is always mounted so changes are spoken.
 */
export function LiveRunPanel({
  run,
  graph,
  titles,
  avatars,
  moods,
  onFollow,
  onClose,
}: {
  run: Run
  graph: Graph
  titles: ReadonlyMap<string, string>
  avatars: ReadonlyMap<string, AvatarSpec>
  moods: ReadonlyMap<string, Mood>
  onFollow: (runId: string) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const errText = useErrText()
  const live = isLive(run.status)
  const cancel = useCancelRun()
  const rerun = useRerun()
  const resume = useResumeRun()
  const elapsed = useElapsed(run.started_at ?? run.created_at, run.finished_at, live)
  const started = new Map(
    run.steps.filter((s) => s.status !== 'pending').map((s) => [s.node_id, s]),
  )
  const stepFailed = run.steps.some((s) => s.status === 'failed')
  return (
    <section
      aria-label={t('helpers.live.title')}
      className="space-y-4 rounded-2xl border bg-card p-4 shadow-xs"
    >
      <LiveHeader run={run} live={live} elapsed={elapsed} />
      <LiveActions
        run={run}
        live={live}
        stepFailed={stepFailed}
        cancel={cancel}
        rerun={rerun}
        resume={resume}
        onFollow={onFollow}
        onClose={onClose}
      />
      <ErrorMessage error={cancel.error ?? rerun.error ?? resume.error} />
      {run.status === 'failed' && (
        <p className="text-sm text-muted-foreground">
          {run.error_code && !stepFailed ? errText(run.error_code) : t('helpers.rerr.generic')}
        </p>
      )}
      {run.status === 'cancelled' && (
        <p className="text-sm text-muted-foreground">{t('helpers.rerr.cancelled')}</p>
      )}
      {started.size === 0 && live && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {t('helpers.run.status.queued')}
        </p>
      )}
      <Trace
        run={run}
        order={orderOf(graph)}
        steps={started}
        graph={graph}
        titles={titles}
        avatars={avatars}
        moods={moods}
        handoffs={run.handoffs}
        errText={errText}
        canResume={run.status === 'failed'}
        resuming={resume.isPending}
        onResume={() => resume.mutate(run.id)}
      />
    </section>
  )
}
