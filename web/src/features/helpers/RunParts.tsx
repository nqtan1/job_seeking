import { Ban, ExternalLink, Play, RotateCcw, X } from 'lucide-react'
import { useI18n, useT } from '@/i18n'
import { Spinner } from '@/components/Spinner'
import { type Run, isLive, useCancelRun, useFlowRuns, useRerun, useResumeRun } from './api'
import { relTime, when } from '@/lib/time'
import { seconds } from './lib'
import { ErrorWithHint, RunStatusBadge } from './ui'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { useElapsed, useErrText } from './playback'
import type { AvatarSpec, Mood } from './avatar'
import { type Graph, orderOf } from './graph'
import { Trace } from './RunTrace'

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
      {run.status === 'failed' &&
        (run.error_code && !stepFailed ? (
          <ErrorWithHint code={run.error_code} message={errText(run.error_code)} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('helpers.rerr.generic')}</p>
        ))}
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
