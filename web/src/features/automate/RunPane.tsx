import { useState } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { type Key, useI18n } from '@/i18n'
import { cn } from 'cn'
import { useRun } from '@/lib/flowRun'
import { when } from '@/lib/time'
import {
  type Run,
  useAgents,
  useFlowRuns,
  useFlowVersions,
  useResumeRun,
} from '@/features/helpers/api'
import { orderOf } from '@/features/helpers/graph'
import { seconds, useLabels } from '@/features/helpers/lib'
import { durationMs } from '@/features/helpers/monitor'
import { useErrText, usePlayback } from '@/features/helpers/playback'
import { RunAnswer } from '@/features/helpers/RunAnswer'
import { Trace } from '@/features/helpers/RunTrace'
import { RunStatusBadge, ViewSwitch } from '@/features/helpers/ui'
import { useAutomateText } from './messages'

/** Status, start time and duration of one run, on one ruled line. */
function Facts({ run }: { run: Run }) {
  const { t, locale } = useI18n()
  const took = durationMs(run)
  return (
    <p className="t-ui flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-rule py-2 text-soft tabular-nums">
      <RunStatusBadge status={run.status} />
      <span>{when(run.started_at ?? run.created_at, locale)}</span>
      {took !== null && <span>{t('helpers.ui.took', { time: seconds(Math.max(took, 0)) })}</span>}
    </p>
  )
}

/** What scrolls under the pane's switch. */
const BODY = 'relative min-w-0 xl:pane:min-h-0 xl:pane:flex-1 xl:pane:overflow-y-auto'

/** The chosen run: its facts, then its answer with the sources, or its step timeline. */
function RunView({ run, answer }: { run: Run; answer: boolean }) {
  const versions = useFlowVersions(run.flow_id)
  const agents = useAgents()
  const resume = useResumeRun()
  const errText = useErrText()
  const graph = versions.data?.find((v) => v.id === run.flow_version_id)?.graph
  const { titles, avatars } = useLabels(graph, agents.data)
  const { moods } = usePlayback(run.steps, run.handoffs)
  const steps = new Map(run.steps.map((s) => [s.node_id, s]))
  return (
    <>
      <Facts run={run} />
      {answer ? (
        <div className="min-w-0 xl:pane:min-h-0 xl:pane:flex-1">
          <RunAnswer fill run={run} graph={graph} facts={false} />
        </div>
      ) : graph ? (
        <div className={BODY}>
          <Trace
            answer={false}
            run={run}
            order={orderOf(graph).filter((id) => steps.has(id))}
            steps={steps}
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
        </div>
      ) : (
        <ListSkeleton rows={3} />
      )}
      <ErrorMessage error={resume.error} />
    </>
  )
}

/** The flow's runs, newest first; the chosen one stays marked. A click swaps the run shown. */
function History({ flowId, runId, live, onPick }: PaneProps & { live?: Run }) {
  const { t, locale } = useI18n()
  const at = useAutomateText()
  const runs = useFlowRuns(flowId).data
  if (!runs?.length) return null
  return (
    <nav aria-label={at('a.history')} className="space-y-2">
      <Kicker>{at('a.history')}</Kicker>
      <ul className="divide-y divide-rule border-y border-ink">
        {runs.map((r) => {
          const shown = live?.id === r.id ? live : r
          const took = shown.finished_at
            ? new Date(shown.finished_at).getTime() - new Date(shown.created_at).getTime()
            : null
          return (
            <li key={r.id}>
              <button
                type="button"
                aria-current={r.id === runId || undefined}
                onClick={() => onPick(r.id)}
                className={cn(
                  't-ui flex min-h-11 w-full flex-wrap items-center gap-x-4 gap-y-1 px-2 text-left tabular-nums outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion',
                  r.id === runId && 'bg-sheet shadow-[inset_2px_0_0_var(--vermilion)]',
                )}
              >
                <RunStatusBadge status={shown.status} />
                <span className="flex-1">{when(r.created_at, locale)}</span>
                {took !== null && (
                  <span className="text-soft">
                    {t('helpers.ui.took', { time: seconds(Math.max(took, 0)) })}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

type PaneProps = { flowId: string; runId: string; onPick: (id: string) => void }

type View = 'answer' | 'steps' | 'history'

/** The run column of a flow's page: the latest run (or the one picked in the history), one view at
 *  a time (its answer, its steps, the flow's runs), as tall as the window. */
export function RunPane({ flowId, runId, onPick }: PaneProps) {
  const { t: tt } = useI18n()
  const t = useAutomateText()
  const run = useRun(runId || undefined)
  const [chosen, setView] = useState<View>('answer')
  // a run without an answer (still going, failed, rejected) shows its steps instead
  const answered = run.data?.status === 'done' && run.data.result?.decision !== 'rejected'
  const view = chosen === 'answer' && !answered ? 'steps' : chosen
  const views: [View, string][] = [
    ['steps', tt('helpers.view.steps')],
    ['history', t('a.history')],
  ]
  if (answered) views.unshift(['answer', tt('helpers.node.output')])
  const pick = (id: string) => {
    onPick(id)
    setView('answer')
  }
  if (!runId) return <p className="t-note">{t('a.no_runs')}</p>
  return (
    <section
      aria-label={tt('helpers.run')}
      className="flex min-w-0 flex-col gap-3 xl:pane:h-full xl:pane:min-h-0"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ViewSwitch label={tt('helpers.view')} views={views} view={view} onView={setView} />
        <Link to={`/automations/runs/${runId}`} className="t-ui text-vermilion underline">
          {t('a.open_run')}
        </Link>
      </div>
      {view === 'history' ? (
        <div className={BODY}>
          <History flowId={flowId} runId={runId} live={run.data} onPick={pick} />
        </div>
      ) : run.data ? (
        <RunView key={run.data.id} run={run.data} answer={view === 'answer'} />
      ) : run.error ? (
        <ErrorMessage error={run.error} />
      ) : (
        <ListSkeleton rows={3} />
      )}
    </section>
  )
}

/** "Schedule: Every day" when the flow has one switched on. */
export function ScheduleLine({ cadence }: { cadence: string | undefined }) {
  const { t } = useI18n()
  const at = useAutomateText()
  if (!cadence) return null
  return (
    <p className="t-ui text-soft">
      {at('a.schedule').replace('{cadence}', t(`helpers.pages.sched.cadence_${cadence}` as Key))}
    </p>
  )
}
