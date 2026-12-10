import { Check, Circle, Clock, Minus, Sparkles, X } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { Spinner } from '@/components/Spinner'
import type { Handoff, Run, Step } from './api'
import { Avatar } from './Avatar'
import type { AvatarSpec, Mood } from './avatar'
import type { Graph } from './graph'
import { seconds, useWide } from './lib'
import { durationMs, nowDoing, stepInput } from './monitor'
import { StepPanel } from './RunStepPanel'
import { Result } from './ui'

/** The answer the person came for: a card with a header band, its fields as tiles and blocks. */
function ResultHero({ run }: { run: Run }) {
  const t = useT()
  if (run.status !== 'done') return null
  const has = Object.keys(run.result ?? {}).length > 0
  if (!has)
    return (
      <p role="status" className="rounded-xl bg-muted px-4 py-3 text-sm">
        {t('helpers.run.no_result')}
      </p>
    )
  const took = durationMs(run)
  const done = run.steps.filter((s) => s.status === 'done').length
  return (
    <section aria-label={t('helpers.node.output')} className="min-w-0">
      <Result
        value={run.result}
        large
        title={
          <div className="flex items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <Sparkles className="size-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold tracking-tight">{t('helpers.node.output')}</h2>
              <p className="text-xs text-muted-foreground">
                {t('helpers.ui.steps_done', { count: done })}
                {took !== null &&
                  ` · ${t('helpers.ui.took', { time: seconds(Math.max(took, 0)) })}`}
              </p>
            </div>
          </div>
        }
      />
    </section>
  )
}

type Status = Step['status']

const RAIL: Record<Status, { icon: ReactNode; ring: string }> = {
  done: { icon: <Check className="size-3.5" />, ring: 'bg-success/15 text-success' },
  running: { icon: <Spinner />, ring: 'bg-accent text-accent-foreground' },
  failed: { icon: <X className="size-3.5" />, ring: 'bg-destructive/15 text-destructive' },
  skipped: { icon: <Minus className="size-3.5" />, ring: 'bg-muted text-muted-foreground' },
  waiting: { icon: <Clock className="size-3.5" />, ring: 'bg-muted text-muted-foreground' },
  pending: { icon: <Circle className="size-2" />, ring: 'bg-muted text-muted-foreground' },
}

type TraceProps = {
  run: Run
  order: string[]
  steps: Map<string, Step>
  graph: Graph
  titles: ReadonlyMap<string, string>
  avatars: ReadonlyMap<string, AvatarSpec>
  moods: ReadonlyMap<string, Mood>
  handoffs: Handoff[]
  errText: (code: string | null | undefined) => string
  canResume: boolean
  resuming: boolean
  onResume: () => void
}

/** Where each step sat in time, as fractions of the whole run (the waterfall bars). */
function useBars(steps: Step[]): Map<string, { left: number; width: number }> {
  return useMemo(() => {
    const t = (v: string | null) => (v ? new Date(v).getTime() : null)
    const starts = steps.map((s) => t(s.started_at)).filter((v): v is number => v !== null)
    const ends = steps.map((s) => t(s.finished_at)).filter((v): v is number => v !== null)
    if (starts.length === 0 || ends.length === 0) return new Map()
    const from = Math.min(...starts)
    const span = Math.max(Math.max(...ends) - from, 1)
    return new Map(
      steps.flatMap((s) => {
        const start = t(s.started_at)
        const end = t(s.finished_at) ?? from + span // still running: to the run's last known end
        if (start === null) return []
        const left = (start - from) / span
        return [
          [s.node_id, { left, width: Math.max(Math.min((end - start) / span, 1 - left), 0.02) }],
        ]
      }),
    )
  }, [steps])
}

/** What to open first: the failed step, the running one, else the result of a finished run,
 *  else the last real step. */
function firstPick(rows: string[], steps: Map<string, Step>, graph: Graph, run: Run) {
  const typeOf = (id: string) => graph.nodes.find((n) => n.id === id)?.type
  const work = (id: string) => typeOf(id) !== 'input' && typeOf(id) !== 'output'
  return (
    rows.find((id) => steps.get(id)?.status === 'failed') ??
    rows.find((id) => steps.get(id)?.status === 'running') ??
    (run.status === 'done' ? rows.find((id) => typeOf(id) === 'output') : undefined) ??
    [...rows].reverse().find((id) => work(id) && steps.get(id)?.status === 'done') ??
    rows.at(-1)
  )
}

/**
 * The run as a trace: the flow top to bottom (status, name, what it is doing now, time, a
 * waterfall bar per step) and the selected step's Input → What it did → Output, or the result
 * card. On a wide screen the details sit beside the list; on a phone they open under their row.
 */
export function Trace(p: TraceProps) {
  const t = useT()
  const rows = p.order.filter((id) => p.steps.has(id))
  const steps = useMemo(() => [...p.steps.values()], [p.steps])
  const bars = useBars(steps)
  const [chosen, setChosen] = useState<string | null>(null)
  const [open, setOpen] = useState(true)
  const wide = useWide()
  const selected = chosen && p.steps.has(chosen) ? chosen : firstPick(rows, p.steps, p.graph, p.run)
  const step = selected ? p.steps.get(selected) : undefined
  const node = p.graph.nodes.find((n) => n.id === selected)
  const nodeOf = (id: string) => p.graph.nodes.find((n) => n.id === id)
  // a finished run opens on its answer, even before its Result step is listed
  const panel =
    p.run.status === 'done' && (chosen === null || node?.type === 'output') ? (
      <ResultHero run={p.run} />
    ) : (
      selected &&
      step && (
        <StepPanel
          key={selected}
          step={step}
          node={node}
          title={p.titles.get(selected) ?? ''}
          input={stepInput(
            p.graph,
            node,
            p.handoffs.filter((h) => h.to_node === selected),
          )}
          errText={p.errText}
          canResume={p.canResume}
          resuming={p.resuming}
          onResume={p.onResume}
        />
      )
    )
  const pick = (id: string) => {
    setOpen(wide || id !== selected || !open) // on a phone, tapping the open row folds it
    setChosen(id)
  }
  return (
    <div className="@container">
      <div className="grid items-start gap-5 @3xl:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
        <ol
          aria-label={t('helpers.view.steps')}
          className="rounded-2xl border bg-muted/30 p-2 @3xl:sticky @3xl:top-4"
        >
          {rows.map((id, i) => (
            <TraceRow
              key={id}
              step={p.steps.get(id)!}
              title={p.titles.get(id) ?? ''}
              doing={nowDoing(p.steps.get(id)!, nodeOf(id), t, p.errText)}
              avatar={p.avatars.get(id)}
              mood={p.moods.get(id)}
              bar={bars.get(id)}
              last={i === rows.length - 1}
              selected={id === selected}
              expanded={wide ? undefined : id === selected && open}
              onSelect={() => pick(id)}
            >
              {!wide && id === selected && open && <div className="px-1 pt-1 pb-3">{panel}</div>}
            </TraceRow>
          ))}
        </ol>
        {wide && panel}
      </div>
    </div>
  )
}

function TraceRow({
  step: s,
  title,
  doing,
  avatar,
  mood,
  bar,
  last,
  selected,
  expanded,
  onSelect,
  children,
}: {
  step: Step
  title: string
  doing: string
  avatar: AvatarSpec | undefined
  mood: Mood | undefined
  bar: { left: number; width: number } | undefined
  last: boolean
  selected: boolean
  /** Set on a phone, where the details open under the row. */
  expanded: boolean | undefined
  onSelect: () => void
  children: ReactNode
}) {
  const t = useT()
  const rail = RAIL[s.status]
  return (
    <li className="relative">
      {!last && (
        <span aria-hidden className="absolute top-9 -bottom-1 left-[1.4rem] w-px bg-border" />
      )}
      <button
        type="button"
        aria-pressed={expanded === undefined ? selected : undefined}
        aria-expanded={expanded}
        onClick={onSelect}
        className={cn(
          'relative flex w-full gap-3 rounded-xl px-2.5 py-2.5 text-left text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
          selected ? 'bg-background shadow-sm ring-1 ring-primary/30' : 'hover:bg-background/70',
        )}
      >
        <span
          className={cn(
            'grid size-6 shrink-0 place-items-center rounded-full ring-4 ring-muted/30',
            rail.ring,
          )}
        >
          {rail.icon}
          <span className="sr-only">{t(`helpers.run.status.${s.status}`)}</span>
        </span>
        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="flex items-center gap-2">
            {avatar && <Avatar spec={avatar} mood={mood} size={20} />}
            <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
            {s.latency_ms != null && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {seconds(s.latency_ms)}
              </span>
            )}
          </span>
          {s.status === 'running' && (
            <span className="block truncate text-xs text-primary motion-safe:animate-pulse">
              {doing}
            </span>
          )}
          {bar && (
            <span aria-hidden className="relative block h-1 rounded-full bg-muted">
              <span
                className={cn(
                  'absolute inset-y-0 rounded-full',
                  s.status === 'failed' ? 'bg-destructive/70' : 'bg-primary/60',
                )}
                style={{ left: `${bar.left * 100}%`, width: `${bar.width * 100}%` }}
              />
            </span>
          )}
        </span>
      </button>
      {children}
    </li>
  )
}
