import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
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
import { Trace } from '@/features/helpers/RunTrace'
import { RunStatusBadge } from '@/features/helpers/ui'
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

/** The chosen run in full: its facts, the answer with its sources and the step timeline. */
function RunView({ run, name }: { run: Run; name: string }) {
  const versions = useFlowVersions(run.flow_id)
  const agents = useAgents()
  const resume = useResumeRun()
  const errText = useErrText()
  const graph = versions.data?.find((v) => v.id === run.flow_version_id)?.graph
  const { titles, avatars } = useLabels(graph, agents.data)
  const { moods } = usePlayback(run.steps, run.handoffs)
  const steps = new Map(run.steps.map((s) => [s.node_id, s]))
  return (
    <div className="space-y-3">
      <Facts run={run} />
      {graph ? (
        <Trace
          run={run}
          name={name}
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
      ) : (
        <ListSkeleton rows={3} />
      )}
      <ErrorMessage error={resume.error} />
    </div>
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

/** The run column of a flow's page: the latest run (or the one picked in the history) in full,
 *  then the history. `runId` is the shown run; its own page is a secondary link. */
export function RunPane({ flowId, runId, name, onPick }: PaneProps & { name: string }) {
  const t = useAutomateText()
  const run = useRun(runId || undefined)
  return (
    <section aria-label={t('a.history')} className="min-w-0 space-y-6">
      <div className="space-y-3">
        {run.data ? (
          <>
            <RunView key={run.data.id} run={run.data} name={name} />
            <Link
              to={`/automations/runs/${run.data.id}`}
              className="t-ui block text-vermilion underline"
            >
              {t('a.open_run')}
            </Link>
          </>
        ) : run.error ? (
          <ErrorMessage error={run.error} />
        ) : runId ? (
          <ListSkeleton rows={3} />
        ) : (
          <p className="t-note">{t('a.no_runs')}</p>
        )}
      </div>
      <Rule />
      <History flowId={flowId} runId={runId} live={run.data} onPick={onPick} />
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
