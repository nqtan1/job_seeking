import { useQueryClient } from '@tanstack/react-query'
import { Maximize2, Play } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { useFlowRuns, useFlows, useRerun, useSchedules, useStartRun } from '@/features/helpers/api'
import '@/features/helpers/lib' // the words of the answer
import { newId } from '@/features/helpers/graph'
import { RunAnswerBody } from '@/features/helpers/RunAnswer'
import { useI18n } from '@/i18n'
import { isLive, useRun } from '@/lib/flowRun'
import { relTime } from '@/lib/time'
import type { TodayBlock } from './layout'
import { Block } from './Lines'
import { useTodayText } from './messages'

const LINK =
  'text-vermilion underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** What a flow brought last, read in place (ADR 0074). It only shows runs that exist: opening Today
 *  never starts one; the flow's schedule does, or the Run button here. */
export function FlowBlock({ block, now }: { block: TodayBlock; now: number }) {
  const t = useTodayText()
  const { locale } = useI18n()
  const id = block.flow_id ?? undefined
  const flows = useFlows()
  const flow = flows.data?.find((f) => f.id === id)
  const runs = useFlowRuns(flow && id, true)
  const schedules = useSchedules(flow && id)
  const start = useStartRun()
  const rerun = useRerun()
  const last = runs.data?.[0]
  const done = runs.data?.find((r) => r.status === 'done')
  const answer = useRun(done?.id)
  const schedule = schedules.data?.find((s) => s.enabled) ?? schedules.data?.[0]
  const live = !!last && isLive(last.status)
  const error = flows.error ?? runs.error ?? answer.error
  const title = block.title || flow?.name || t('w.flow')

  // a run that ends moves from "In progress" to "Results": the page's other blocks follow
  const qc = useQueryClient()
  useEffect(() => {
    if (live) return () => void qc.invalidateQueries({ queryKey: ['today'] })
  }, [live, qc])

  const next = useNext(schedule)
  if (flows.data && !flow)
    return (
      <Block id={`flow-${id}`} title={title} count={0} note={t('w.gone')}>
        {null}
      </Block>
    )
  // the same question again: the schedule's, else the last run's
  const run = () => {
    if (!id) return
    if (!schedule && last) rerun.mutate(last.id)
    else
      start.mutate({
        id,
        inputs: (schedule?.inputs ?? {}) as Record<string, string>,
        jobId: schedule?.job_id,
        key: newId(),
      })
  }
  const refused = start.error ?? rerun.error
  return (
    <Block
      id={`flow-${id}`}
      title={title}
      className="pane:min-h-64"
      note={null}
      more={
        <>
          <Button
            size="icon"
            variant="ghost"
            disabled={live || !flow || start.isPending || rerun.isPending}
            aria-label={`${t('w.run')}: ${title}`}
            title={t('w.run')}
            onClick={run}
          >
            <Play />
          </Button>
          <Link
            to={done ? `/automations/runs/${done.id}` : `/automate?flow=${id}`}
            aria-label={`${t('w.open')}: ${title}`}
            title={t('w.open')}
            className={buttonVariants({ size: 'icon', variant: 'ghost' })}
          >
            <Maximize2 />
          </Link>
        </>
      }
      footer={
        <>
          {last && <Status status={last.status} waits={!last.wake_at} runId={last.id} />}
          {done && `${relTime(done.finished_at ?? done.created_at, locale, now)} · `}
          <Link to={`/automate?flow=${id}`} className={LINK}>
            {next}
          </Link>
          <ErrorMessage error={refused} />
        </>
      }
    >
      <ErrorMessage error={error} />
      {answer.data?.result?.decision === 'rejected' ? (
        <p className="t-note">{t('w.rejected')}</p>
      ) : answer.data ? (
        <div className="text-[15px] leading-snug break-words">
          <RunAnswerBody run={answer.data} />
        </div>
      ) : runs.data && !done ? (
        !live && <p className="t-note">{t('w.no_result')}</p>
      ) : (
        !error && <ListSkeleton rows={2} />
      )}
    </Block>
  )
}

/** Only what the answer above does not say: it is being made, it waits for you, or it failed. */
function Status({ status, waits, runId }: { status: string; waits: boolean; runId: string }) {
  const t = useTodayText()
  if (status === 'waiting' && waits)
    return (
      <Link to={`/automations/runs/${runId}`} className={`${LINK} block`}>
        {t('w.review')}
      </Link>
    )
  if (status === 'failed')
    return (
      <Link to={`/automations/runs/${runId}`} className={`${LINK} block`}>
        {t('w.failed')}
      </Link>
    )
  if (status === 'queued' || status === 'running' || status === 'waiting')
    return (
      <span role="status" className="block text-ink">
        {t('w.working')}
      </span>
    )
  return null
}

/** When its schedule runs it next, in words. */
function useNext(schedule: { enabled: boolean; next_run_at: string } | undefined) {
  const t = useTodayText()
  const { locale } = useI18n()
  if (!schedule?.enabled) return t(schedule ? 'w.paused' : 'w.no_schedule')
  const at = new Date(schedule.next_run_at)
  const day = { weekday: 'long', hour: '2-digit', minute: '2-digit' } as const
  return t('w.next', { when: new Intl.DateTimeFormat(locale, day).format(at) })
}
