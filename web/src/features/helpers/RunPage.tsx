import '@/features/helpers/lib'
import { Ban, ChevronRight, Pause, Play } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { useI18n, useT } from '@/i18n'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ProgressBar } from '@/components/ProgressBar'
import { ListSkeleton } from '@/components/Skeleton'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { KeepButton } from '@/features/results/KeepButton'
import { track } from '@/lib/analytics'
import { isLive, useReviewRun, useRun } from '@/lib/flowRun'
import { SUMMARY } from '@/lib/ui'
import { replayFrames, useElapsed, useErrText, usePlayback } from './playback'
import {
  type Run,
  isConflict,
  useAgents,
  useCancelRun,
  useFlow,
  useFlowVersions,
  useRerun,
  useResumeRun,
  useSpecs,
  useToolTable,
} from './api'
import { answerFields, answerText, labelsOf } from './answer'
import { DataFlowTable } from './FlowPanels'
import { type Graph, orderOf } from './graph'
import { when } from '@/lib/time'
import { seconds, useLabels } from './lib'
import { durationMs, firstPick, startedText } from './monitor'
import { waitingReview } from './report'
import { ReviewPanel } from './ReviewPanel'
import { RunAnswer } from './RunAnswer'
import { MapSection } from './RunMap'
import { Rejected, RunRating } from './RunOutcome'
import { Trace } from './RunTrace'
import { Details, ErrorWithHint, RunStatusBadge } from './ui'
import type { Selection } from './Canvas'
import { ResumeButton } from './RunParts'

export function RunPage() {
  const t = useT()
  const { runId } = useParams()
  const run = useRun(runId)
  const tools = useToolTable()
  const flow = useFlow(run.data?.flow_id) // its name titles the page and a kept result
  // while it runs, the page is a monitor ("Live view", ADR 0044); afterwards the run's record
  const live = !!run.data && isLive(run.data.status)
  useEffect(() => {
    if (live) track('live_view_opened')
  }, [live])
  if (run.data && tools.data) return <View run={run.data} name={flow.data?.name} />
  return (
    <Page title={t('helpers.run')} back={{ to: '/automate', label: t('nav.flows') }}>
      {run.error || tools.error ? (
        <ErrorMessage error={run.error ?? tools.error} />
      ) : (
        <ListSkeleton />
      )}
    </Page>
  )
}

type Moods = ReturnType<typeof usePlayback>['moods']
type ReplayState = { i: number; playing: boolean; status: string }

function useReplay(run: Run, graph: Graph | undefined, moods: Moods) {
  // Replay position. It belongs to one run status: when the run changes under it (a resume, say)
  // the replay is dropped instead of pointing at frames that no longer exist.
  const [replayState, setReplay] = useState<ReplayState | null>(null)
  const replay = replayState?.status === run.status ? replayState : null
  const frame = replay?.i ?? null
  const frames = useMemo(() => replayFrames(run.steps), [run.steps])
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  const playing = replay?.playing === true

  useEffect(() => {
    if (!playing) return
    const id = setInterval(
      () => setReplay((r) => r && (r.i + 1 >= frames.length ? null : { ...r, i: r.i + 1 })),
      calm ? 200 : 800,
    )
    return () => clearInterval(id)
  }, [playing, frames.length, calm])

  const shown = frame === null ? moods : frames[frame]
  const replayPackets = useMemo(() => {
    if (frame === null || !graph || calm) return undefined
    const node = [...run.steps].sort((a, b) => a.position - b.position)[frame]?.node_id
    return new Map(
      run.handoffs.filter((h) => h.to_node === node).map((h) => [h.edge_id, frame + 1]),
    )
  }, [frame, graph, calm, run.steps, run.handoffs])
  return { replay, setReplay, frame, frames, playing, shown, replayPackets }
}

const ENDED = new Set(['done', 'skipped', 'failed'])

/** Where the run is: how many steps ended (the bar) and which one runs ("step N of M"). */
function progressOf(run: Run) {
  const total = run.steps.length
  const ended = run.steps.filter((s) => ENDED.has(s.status)).length
  const at = [...run.steps]
    .sort((a, b) => a.position - b.position)
    .findIndex((s) => s.status === 'running')
  const pct = run.status === 'done' ? 100 : total ? Math.round((ended / total) * 100) : 0
  return { total, pct, n: at >= 0 ? at + 1 : Math.min(ended + 1, total) }
}

/** Started time · running for (or took) · step N of M, each its own phrase. */
function RunMeta({ run, live }: { run: Run; live: boolean }) {
  const { t, locale } = useI18n()
  const elapsed = useElapsed(run.started_at ?? run.created_at, run.finished_at, live)
  const took = durationMs(run)
  const { total, n } = progressOf(run)
  const parts = [
    startedText(run, t, locale, live),
    live
      ? t('helpers.monitor.running_for', { time: seconds(elapsed) })
      : took !== null && t('helpers.ui.took', { time: seconds(Math.max(took, 0)) }),
    live && total > 0 && t('helpers.monitor.step_of', { n, total }),
  ].filter((p): p is string => !!p)
  return (
    <p className="flex flex-wrap gap-x-1.5 text-sm text-muted-foreground tabular-nums">
      {parts.map((p, i) => (
        <Fragment key={p}>
          {i > 0 && <span aria-hidden>·</span>}
          <span>{p}</span>
        </Fragment>
      ))}
    </p>
  )
}

function RunActions({ run, live, stepFailed, name, graph, resume, cancel }: ActionProps) {
  const t = useT()
  const say = { yes: t('helpers.answer.yes'), no: t('helpers.answer.no') }
  const rerun = useRerun()
  const navigate = useNavigate()
  return (
    <div className="flex flex-wrap items-center gap-2">
      {live && (
        <ConfirmButton
          label={
            <>
              <Ban data-icon="inline-start" />
              {t('helpers.run.cancel')}
            </>
          }
          confirmLabel={t('helpers.run.cancel_confirm')}
          cancelLabel={t('helpers.run.keep_going')}
          pending={cancel.isPending}
          onConfirm={(reset) => cancel.mutate(run.id, { onSettled: reset })}
        />
      )}
      {run.status === 'failed' && !stepFailed && <ResumeButton runId={run.id} resume={resume} />}
      {!live && (
        <Button
          size="sm"
          variant="outline"
          disabled={rerun.isPending}
          onClick={() =>
            rerun.mutate(run.id, { onSuccess: (r) => navigate(`/automations/runs/${r.id}`) })
          }
        >
          {rerun.isPending ? <Spinner /> : <Play data-icon="inline-start" />}
          {t('helpers.live.again')}
        </Button>
      )}
      {run.status === 'done' && run.result && run.result.decision !== 'rejected' && (
        <KeepButton
          result={run.result}
          text={answerText(answerFields(run.result), labelsOf(graph, 'output'), say)}
          at={run.created_at}
          name={name}
        />
      )}
      <ErrorMessage error={rerun.error} />
    </div>
  )
}

type HeaderProps = {
  run: Run
  live: boolean
  stepFailed: boolean
  resume: ReturnType<typeof useResumeRun>
  cancel: ReturnType<typeof useCancelRun>
}

type ActionProps = HeaderProps & { name: string | undefined; graph: Graph | undefined }

/** Status (the "Live view" pill while it runs), when and how far, then the bar. With an answer on
 *  the page these facts are in its margin (`answered`). */
function RunHeader(p: HeaderProps & { answered: boolean }) {
  const { t, locale } = useI18n()
  const errText = useErrText()
  const { run, live, stepFailed } = p
  const { pct } = progressOf(run)
  return (
    <div className="space-y-3">
      {!p.answered && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {live ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
              <span
                aria-hidden
                className="size-2 rounded-full bg-primary motion-safe:animate-pulse"
              />
              {t('helpers.monitor.title')}
            </span>
          ) : (
            <RunStatusBadge status={run.status} />
          )}
          <RunMeta run={run} live={live} />
        </div>
      )}
      {live && <ProgressBar label={t('helpers.monitor.progress')} value={pct} className="h-2" />}
      <ErrorMessage error={p.resume.error ?? p.cancel.error} />
      {run.status === 'failed' && run.error_code && !stepFailed && (
        <div role="alert" className="rounded-xl bg-destructive/10 px-4 py-3">
          <ErrorWithHint code={run.error_code} message={errText(run.error_code)} />
        </div>
      )}
      <div role="status" className="sr-only" aria-live="polite">
        {t(`helpers.run.status.${run.status}`)}
      </div>
      {run.status === 'waiting' && (
        <p className="text-sm text-muted-foreground">
          {run.wake_at
            ? t('helpers.run.waiting_until', { time: when(run.wake_at, locale) })
            : t('helpers.review.waiting')}
        </p>
      )}
      {run.status === 'cancelled' && run.error_code && (
        <p className="text-sm text-muted-foreground">{errText(run.error_code)}</p>
      )}
    </div>
  )
}

function ReplayControls({
  run,
  live,
  replay,
  setReplay,
  frame,
  frameCount,
  playing,
}: {
  run: Run
  live: boolean
  replay: ReplayState | null
  setReplay: (r: ReplayState) => void
  frame: number | null
  frameCount: number
  playing: boolean
}) {
  const t = useT()
  if (live || run.steps.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-3 border-t pt-3">
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          setReplay(
            playing && replay
              ? { ...replay, playing: false }
              : { i: 0, playing: true, status: run.status },
          )
        }
        aria-pressed={playing}
      >
        {playing ? <Pause data-icon="inline-start" /> : <Play data-icon="inline-start" />}
        {t('helpers.replay')}
      </Button>
      {frame !== null && (
        <input
          type="range"
          min={0}
          max={Math.max(frameCount - 1, 0)}
          value={frame}
          aria-label={t('helpers.replay')}
          onChange={(e) =>
            setReplay({ i: Number(e.target.value), playing: false, status: run.status })
          }
          className="min-w-40 flex-1 accent-primary"
        />
      )}
    </div>
  )
}

/** The decision a run is waiting for (the panel shows a refusal); a 409 reloads the run, and once
 *  the panel is gone this says why. */
function ReviewArea({ run }: { run: Run }) {
  const t = useT()
  const review = useReviewRun()
  const step = waitingReview(run)
  return (
    <>
      {step ? (
        <ReviewPanel key={step.node_id} run={run} step={step} review={review} />
      ) : (
        isConflict(review.error) && (
          <p role="alert" className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
            {t('helpers.review.conflict')}
          </p>
        )
      )}
    </>
  )
}

/** The steps and the map under an answer: folded, since the answer is what the person came for. The
 *  map measures its frame when it is drawn, so it is only drawn once open. */
function HowMade({ children }: { children: ReactNode }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="group space-y-4 border-t-2 border-ink pt-3"
    >
      <summary className={SUMMARY}>
        <ChevronRight aria-hidden className="size-4 transition-transform group-open:rotate-90" />
        {t('helpers.answer.how')}
      </summary>
      {open && children}
    </details>
  )
}

/** The run step by step: the list, the selected step's details, and the map with its replay. */
function RunSteps({
  run,
  graph,
  resume,
}: {
  run: Run
  graph: Graph
  resume: ReturnType<typeof useResumeRun>
}) {
  const agents = useAgents()
  const { specs } = useSpecs(graph)
  const { titles, avatars } = useLabels(graph, agents.data)
  const { moods, packets } = usePlayback(run.steps, run.handoffs)
  // the step shown in the details, also lit on the map; a picked link shows its data instead
  const [chosen, setChosen] = useState<string | null>(null)
  const [edge, setEdge] = useState<Selection>(null)
  const r = useReplay(run, graph, moods)
  const errText = useErrText()
  const stepOf = useMemo(() => new Map(run.steps.map((s) => [s.node_id, s])), [run.steps])
  const order = orderOf(graph).filter((id) => stepOf.has(id))
  const selected =
    chosen && stepOf.has(chosen) ? chosen : firstPick(order, stepOf, graph, run, false)
  const select = (s: Selection) => {
    setEdge(s?.kind === 'edge' ? s : null)
    if (s?.kind === 'node' && stepOf.has(s.id)) setChosen(s.id)
  }

  return (
    <Trace
      run={run}
      order={order}
      steps={stepOf}
      graph={graph}
      titles={titles}
      avatars={avatars}
      moods={r.shown}
      handoffs={run.handoffs}
      errText={errText}
      canResume={run.status === 'failed'}
      resuming={resume.isPending}
      onResume={() => resume.mutate(run.id)}
      selected={selected}
      onSelect={setChosen}
      map={
        <MapSection
          run={run}
          graph={graph}
          specs={specs}
          titles={titles}
          avatars={avatars}
          moods={r.shown}
          packets={r.replayPackets ?? packets}
          selection={edge ?? (selected ? { kind: 'node', id: selected } : null)}
          onSelect={select}
        >
          <ReplayControls
            run={run}
            live={isLive(run.status)}
            replay={r.replay}
            setReplay={r.setReplay}
            frame={r.frame}
            frameCount={r.frames.length}
            playing={r.playing}
          />
          <Details>
            <DataFlowTable
              graph={graph}
              titles={titles}
              avatars={avatars}
              handoffs={run.handoffs}
              onSelect={select}
            />
          </Details>
        </MapSection>
      }
    />
  )
}

function View({ run, name }: { run: Run; name: string | undefined }) {
  const t = useT()
  const versions = useFlowVersions(run.flow_id)
  const graph: Graph | undefined = versions.data?.find((v) => v.id === run.flow_version_id)?.graph
  const resume = useResumeRun()
  const cancel = useCancelRun()
  const stepFailed = run.steps.some((s) => s.status === 'failed')
  const rejected = run.result?.decision === 'rejected'
  const answered = run.status === 'done' && !rejected
  const header = { run, live: isLive(run.status), stepFailed, resume, cancel }
  const steps = graph ? (
    <RunSteps run={run} graph={graph} resume={resume} />
  ) : (
    <ListSkeleton rows={3} />
  )

  return (
    <Page
      title={name ?? t('helpers.run')}
      back={{ to: '/automate', label: t('nav.flows') }}
      actions={<RunActions {...header} name={name} graph={graph} />}
    >
      <div className="mx-auto max-w-[100rem] space-y-6">
        <RunHeader {...header} answered={answered} />
        <ReviewArea run={run} />
        {rejected && graph && (
          <Rejected run={run} graph={graph} note={String(run.result?.note ?? '')} />
        )}
        {answered ? (
          <>
            <RunAnswer run={run} graph={graph}>
              <RunRating run={run} />
            </RunAnswer>
            <HowMade>{steps}</HowMade>
          </>
        ) : (
          <>
            {rejected && <RunRating run={run} />}
            {steps}
          </>
        )}
      </div>
    </Page>
  )
}
