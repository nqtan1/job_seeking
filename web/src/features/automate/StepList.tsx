import { MenuButton } from '@/components/ContextMenu'
import { type ContextMenuApi, useContextMenu } from '@/components/contextMenu'
import type { ComponentProps } from 'react'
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
import { StepMenu, type StepTarget } from './StepMenu'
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
  onRemove,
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
  onRemove: (id: string) => void
}) {
  const t = useAutomateText()
  const tt = useT()
  const reviewRun = useReviewRun() // one waiting review at a time
  const count = line.steps.length
  const menu = useContextMenu<StepTarget>((a, b) => a.id === b.id)
  const drag = useListDrag(line.steps, onReorder, onAdd)
  const { gap, setGap, lift, setLift, said, say, root, over, drop } = drag
  const end = (kind: string, node: Line['input'] | Line['output'], at: number) => (
    <EndRow
      kind={kind}
      node={node}
      live={placed.get(node.id)}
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
        menu={stepMenu(menu, x.id, i)}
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
      <StepMenu menu={menu} count={count} acts={{ onSelect, onReorder, onRemove }} />
      <Hints said={said} count={count} />
      <AddStep tools={tools} onAdd={onAdd} />
    </section>
  )
}

const stepMenu = (menu: ContextMenuApi<StepTarget>, id: string, i: number) => ({
  row: menu.rowProps({ id, i }),
  button: <MenuButton menu={menu} target={{ id, i }} />,
})

/** The fixed first (Start) and last (Result) rows: no number, no menu. */
function EndRow({
  node,
  ...rest
}: { node: Line['input'] | Line['output'] } & Omit<
  ComponentProps<typeof StepRow>,
  'n' | 'title' | 'review' | 'selected'
>) {
  const title = node.fields.map((f) => f.label).join(', ')
  return <StepRow n={null} title={title} review={false} selected={false} {...rest} />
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
