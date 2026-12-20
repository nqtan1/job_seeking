import { Ban, ExternalLink, Play, RotateCcw, X } from 'lucide-react'
import { useI18n, useT } from '@/i18n'
import { Spinner } from '@/components/Spinner'
import { isLive } from '@/lib/flowRun'
import { type Run, useCancelRun, useFlowRuns, useRerun, useResumeRun } from './api'
import { relTime, when } from '@/lib/time'
import { seconds } from './lib'
import { ErrorWithHint, RunStatusBadge } from './ui'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { PANEL } from '@/lib/ui'
import { useElapsed, useErrText } from './playback'
import type { AvatarSpec, Mood } from '@/components/agent/lib'
import { type Graph, orderOf } from './graph'
import { Trace } from './RunTrace'
import { cn } from 'cn'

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

function LiveHeader({
  run,
  live,
  elapsed,
  onClose,
}: {
  run: Run
  live: boolean
  elapsed: number
  onClose: () => void
}) {
  const { t, locale } = useI18n()
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold tracking-tight">{t('helpers.live.title')}</h2>
            <RunStatusBadge status={run.status} />
            {live && <Spinner />}
          </div>
          <p className="text-sm text-muted-foreground tabular-nums">
            {t(live ? 'helpers.live.elapsed' : 'helpers.ui.took', { time: seconds(elapsed) })}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('helpers.live.close')}
          title={t('helpers.live.close')}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div role="status" className="sr-only">
        {t(`helpers.run.status.${run.status}`)}
      </div>
      {run.status === 'waiting' &&
        (run.wake_at ? (
          <p className="text-sm text-muted-foreground">
            {t('helpers.run.waiting_until', { time: when(run.wake_at, locale) })}
          </p>
        ) : (
          <p className="text-sm">
            {t('helpers.review.waiting')}{' '}
            <Link to={`/automations/runs/${run.id}`} className="font-medium text-primary underline">
              {t('helpers.review.open')}
            </Link>
          </p>
        ))}
    </>
  )
}

/** Resume a failed run (the run page and the editor's Live view share it). */
export function ResumeButton(p: { runId: string; resume: ReturnType<typeof useResumeRun> }) {
  const t = useT()
  return (
    <Button size="sm" disabled={p.resume.isPending} onClick={() => p.resume.mutate(p.runId)}>
      {p.resume.isPending ? <Spinner /> : <RotateCcw data-icon="inline-start" />}
      {t('helpers.run.resume')}
    </Button>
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
}: {
  run: Run
  live: boolean
  stepFailed: boolean
  cancel: ReturnType<typeof useCancelRun>
  rerun: ReturnType<typeof useRerun>
  resume: ReturnType<typeof useResumeRun>
  onFollow: (runId: string) => void
}) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-1">
      {live && (
        <Button
          variant="ghost"
          size="sm"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate(run.id)}
        >
          <Ban data-icon="inline-start" />
          {t('helpers.run.cancel')}
        </Button>
      )}
      {run.status === 'failed' && !stepFailed && <ResumeButton runId={run.id} resume={resume} />}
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
        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
      >
        <ExternalLink data-icon="inline-start" aria-hidden />
        {t('helpers.live.full')}
      </Link>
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
    <section aria-label={t('helpers.live.title')} className={cn(PANEL, 'space-y-4')}>
      <LiveHeader run={run} live={live} elapsed={elapsed} onClose={onClose} />
      <LiveActions
        run={run}
        live={live}
        stepFailed={stepFailed}
        cancel={cancel}
        rerun={rerun}
        resume={resume}
        onFollow={onFollow}
      />
      <ErrorMessage error={cancel.error ?? rerun.error ?? resume.error} />
      {run.status === 'failed' &&
        (run.error_code && !stepFailed ? (
          <ErrorWithHint code={run.error_code} message={errText(run.error_code)} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('helpers.rerr.generic')}</p>
        ))}
      {run.status === 'cancelled' && (
        <p className="text-sm text-muted-foreground">{errText(run.error_code ?? 'cancelled')}</p>
      )}
      {run.status === 'done' && run.result?.decision === 'rejected' && (
        <p className="text-sm text-muted-foreground">{t('helpers.review.rejected')}</p>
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
