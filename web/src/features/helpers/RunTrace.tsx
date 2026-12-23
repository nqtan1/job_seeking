import { Check, Circle, Clock, Minus, X } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { Spinner } from '@/components/Spinner'
import type { Handoff, Run, Step } from './api'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import type { AvatarSpec, Mood } from '@/components/agent/lib'
import type { Graph } from './graph'
import { seconds, useWide } from './lib'
import { firstPick, nowDoing, stepInput } from './monitor'
import { RunAnswer } from './RunAnswer'
import { StepPanel } from './RunStepPanel'

type Status = Step['status']

// list | details; the full page adds the map: list | map | details (the map under both when narrower)
const GRID = '@3xl:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]'
const GRID_FULL =
  '@3xl:grid-cols-[minmax(14rem,17rem)_minmax(0,1fr)] @7xl:grid-cols-[minmax(13rem,16rem)_minmax(0,1.3fr)_minmax(18rem,1fr)]'
const COLUMN_TITLE = 't-caps text-soft'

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
  /** The full run page: the flow map between the steps and the details (three columns), and the
   *  selected step owned by the page so the map can show it. The page prints the result itself. */
  map?: ReactNode
  selected?: string
  onSelect?: (id: string) => void
  /** False where the page shows the answer in a view of its own: the trace is the steps only. */
  answer?: boolean
}

/**
 * The run as a trace: the flow top to bottom (status, name, what it is doing now, time, a
 * waterfall bar per step) and the selected step's Input → What it did → Output, or the result
 * card. On a wide screen the details sit beside the list; on a phone they open under their row.
 */
export function Trace(p: TraceProps) {
  const t = useT()
  const rows = p.order.filter((id) => p.steps.has(id))
  const [chosen, setChosen] = useState<string | null>(null)
  const [open, setOpen] = useState(true)
  const wide = useWide()
  const headingId = useId()
  const full = p.map !== undefined
  const answer = p.answer !== false && !full
  const selected =
    p.selected ??
    (chosen && p.steps.has(chosen) ? chosen : firstPick(rows, p.steps, p.graph, p.run, answer))
  const step = selected ? p.steps.get(selected) : undefined
  const node = p.graph.nodes.find((n) => n.id === selected)
  const nodeOf = (id: string) => p.graph.nodes.find((n) => n.id === id)
  // a finished run opens on its answer, even before its Result step is listed
  const panel =
    answer && p.run.status === 'done' && (chosen === null || node?.type === 'output') ? (
      <RunAnswer run={p.run} graph={p.graph} facts={false} />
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
    p.onSelect?.(id)
  }
  const list = (
    <ol aria-label={t('helpers.view.steps')} className="divide-y divide-rule border-y border-ink">
      {rows.map((id, i) => (
        <TraceRow
          key={id}
          step={p.steps.get(id)!}
          title={p.titles.get(id) ?? ''}
          doing={nowDoing(p.steps.get(id)!, nodeOf(id), t, p.errText)}
          avatar={p.avatars.get(id)}
          mood={p.moods.get(id)}
          last={i === rows.length - 1}
          selected={id === selected}
          expanded={wide ? undefined : id === selected && open}
          onSelect={() => pick(id)}
        >
          {!wide && id === selected && open && <div className="px-1 pt-1 pb-3">{panel}</div>}
        </TraceRow>
      ))}
    </ol>
  )
  return (
    <div className="@container space-y-5">
      <div className={cn('grid items-start gap-5', full ? GRID_FULL : GRID)}>
        {full ? (
          <section
            aria-labelledby={headingId}
            className="space-y-2 @3xl:sticky @3xl:top-20 pane:@3xl:top-0"
          >
            <h2 id={headingId} className={COLUMN_TITLE}>
              {t('helpers.view.steps')}
            </h2>
            {list}
          </section>
        ) : (
          <div className="@3xl:sticky @3xl:top-4">{list}</div>
        )}
        {full && (
          <div className="min-w-0 @3xl:order-last @3xl:col-span-2 @7xl:order-none @7xl:col-span-1">
            {p.map}
          </div>
        )}
        {wide &&
          (full ? <div className="min-w-0 rounded-2xl border bg-card p-4">{panel}</div> : panel)}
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
      {/* the rail joins the step icons; an open detail (phone) would cut through it */}
      {!last && !expanded && (
        <span aria-hidden className="absolute top-9 -bottom-1 left-[1.4rem] w-px bg-rule" />
      )}
      <button
        type="button"
        aria-pressed={expanded === undefined ? selected : undefined}
        aria-expanded={expanded}
        onClick={onSelect}
        className={cn(
          'relative flex min-h-11 w-full gap-3 px-2.5 py-2.5 text-left outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-vermilion',
          selected ? 'bg-sheet shadow-[inset_2px_0_0_var(--vermilion)]' : 'hover:bg-sheet',
        )}
      >
        <span className={cn('grid size-6 shrink-0 place-items-center rounded-full', rail.ring)}>
          {rail.icon}
          <span className="sr-only">{t(`helpers.run.status.${s.status}`)}</span>
        </span>
        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="flex items-center gap-2">
            {avatar && <AgentAvatar spec={avatar} mood={mood} size={20} />}
            <span className="t-body min-w-0 flex-1 truncate font-semibold">{title}</span>
            {s.latency_ms != null && (
              <span className="t-ui shrink-0 text-soft tabular-nums">{seconds(s.latency_ms)}</span>
            )}
          </span>
          {s.status === 'running' && (
            <span className="block truncate text-xs text-primary motion-safe:animate-pulse">
              {doing}
            </span>
          )}
        </span>
      </button>
      {children}
    </li>
  )
}
