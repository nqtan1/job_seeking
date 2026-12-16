import { FlowReview } from '@/components/agent/FlowReview'
import { useT } from '@/i18n'
import type { RunStep } from '@/lib/useRunEvents'
import { type Tool, toolText } from '@/lib/tools'
import { useReviewRun } from '@/lib/flowRun'
import { AddStep } from './AddStep'
import type { Line, Step } from './lib'
import { useAutomateText } from './messages'
import { StepRow } from './StepRow'

/** Start, the numbered steps, Result, with each one's live state in a run; a step waiting for a
 *  review shows the review under it. */
export function StepList({
  line,
  placed,
  runId,
  selected,
  problems,
  tools,
  onSelect,
  onAdd,
}: {
  line: Line
  placed: ReadonlyMap<string, RunStep>
  runId: string
  selected: string
  problems: (id: string) => string[]
  tools: Tool[]
  onSelect: (id: string) => void
  onAdd: (tool: string) => void
}) {
  const t = useAutomateText()
  const tt = useT()
  const reviewRun = useReviewRun() // one waiting review at a time; refreshes the run, Today, Inbox
  const end = (kind: string, node: Line['input'] | Line['output']) => (
    <StepRow
      n={null}
      kind={kind}
      title={node.fields.map((f) => f.label).join(', ')}
      live={placed.get(node.id)}
      review={false}
      selected={false}
      problems={problems(node.id)}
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
      <ol className="space-y-2">
        {end(t('a.start'), line.input)}
        {line.steps.map(row)}
        {end(t('a.result'), line.output)}
      </ol>
      {!line.steps.length && <p className="t-note">{t('a.no_steps')}</p>}
      <AddStep tools={tools} onAdd={onAdd} />
    </section>
  )
}
