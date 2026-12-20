import { FlowReview } from '@/components/agent/FlowReview'
import { useT } from '@/i18n'
import type { RunStep } from '@/lib/useRunEvents'
import { type Tool, toolText } from '@/lib/tools'
import { useReviewRun } from '@/lib/flowRun'
import { AddStep } from './AddStep'
import { Grip } from './Grip'
import type { Line, Step } from './lib'
import { useListDrag } from './useListDrag'
import { useAutomateText } from './messages'
import { StepRow } from './StepRow'

/** Start, the numbered steps, Result, with each one's live state in a run; a step waiting for a
 *  review shows the review under it. A step moves by its grip: drag it, or Space to lift, arrows
 *  to move, Space to drop, Escape to cancel. A tool dragged from "Add a step" drops between rows. */
export function StepList({
  line,
  placed,
  runId,
  selected,
  problems,
  tools,
  onSelect,
  onAdd,
  onReorder,
}: {
  line: Line
  placed: ReadonlyMap<string, RunStep>
  runId: string
  selected: string
  problems: (id: string) => string[]
  tools: Tool[]
  onSelect: (id: string) => void
  /** `at`: the index to insert at; none = the end. */
  onAdd: (tool: string, at?: number) => void
  /** Move a step so it ends at index `to`. */
  onReorder: (id: string, to: number) => void
}) {
  const t = useAutomateText()
  const tt = useT()
  const reviewRun = useReviewRun() // one waiting review at a time; refreshes the run, Today, Inbox
  const count = line.steps.length
  const { gap, setGap, lift, setLift, said, say, root, over, drop } = useListDrag(
    line.steps,
    onReorder,
    onAdd,
  )
  const end = (kind: string, node: Line['input'] | Line['output'], at: number) => (
    <StepRow
      n={null}
      kind={kind}
      title={node.fields.map((f) => f.label).join(', ')}
      live={placed.get(node.id)}
      review={false}
      selected={false}
      problems={problems(node.id)}
      gap={gap === at && (at > 0 || !count) ? (at ? 'before' : 'after') : null}
      onDragOver={over(() => at)}
      onDrop={drop}
    />
  )
  const row = (x: Step, i: number) => {
    const at = placed.get(x.id)
    const review = !!at && at.state === 'waiting' && (at.review || x.tool === 'review')
    return (
      <StepRow
        key={x.id}
        n={i + 1}
        kind={t('a.step_n', i + 1)}
        title={toolText(tt, x.tool, 'name')}
        live={at}
        review={review}
        selected={x.id === selected}
        problems={problems(x.id)}
        onSelect={() => onSelect(x.id)}
        handle={
          <Grip
            id={x.id}
            n={i + 1}
            of={count}
            lifted={lift?.id === x.id}
            onLift={(on) => setLift(on ? { id: x.id, from: i } : null)}
            onMove={(to) => onReorder(x.id, to)}
            onCancel={() => lift && onReorder(x.id, lift.from)}
            say={say}
          />
        }
        gap={gap === i ? 'before' : null}
        onDragOver={over((e) => {
          const r = e.currentTarget.getBoundingClientRect()
          return e.clientY > r.top + r.height / 2 ? i + 1 : i
        })}
        onDrop={drop}
      >
        {review && (
          <div className="mt-2">
            <FlowReview key={at.id} runId={runId} nodeId={x.id} review={reviewRun} />
          </div>
        )}
      </StepRow>
    )
  }
  return (
    <section aria-label={t('a.steps')} className="min-w-0 space-y-2">
      <ol ref={root} className="space-y-2" onDragEnd={() => setGap(null)}>
        {end(t('a.start'), line.input, 0)}
        {line.steps.map(row)}
        {end(t('a.result'), line.output, count)}
      </ol>
      <Hints said={said} count={count} />
      <AddStep tools={tools} onAdd={onAdd} />
    </section>
  )
}

/** The screen-reader announcements of the drag, then the hint line (or the empty note). */
function Hints({ said, count }: { said: string; count: number }) {
  const t = useAutomateText()
  return (
    <>
      <p aria-live="assertive" className="sr-only">
        {said}
      </p>
      <p className="t-note">{t(count ? 'a.drag_hint' : 'a.no_steps')}</p>
    </>
  )
}
