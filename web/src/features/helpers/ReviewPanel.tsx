import type { useReviewRun } from '@/lib/flowRun'
import './lib' // registers the Studio messages
import { TriangleAlert } from 'lucide-react'
import { FlowReview } from '@/components/agent/FlowReview'
import { Panel } from '@/components/Panel'
import { useT } from '@/i18n'
import type { Run, Step } from './api'
import { Report } from './Report'
import { researchStep } from './report'

/** What the checks found (or what to look for), one line each. */
function Warnings({ text }: { text: string }) {
  const t = useT()
  if (!text.trim()) return null
  return (
    <div className="flex gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{t('helpers.review.check')}</p>
        <ul className="space-y-0.5 break-words">
          {text
            .split('\n')
            .filter((line) => line.trim())
            .map((line, i) => (
              <li key={i}>{line}</li>
            ))}
        </ul>
      </div>
    </div>
  )
}

/** A run stopped on a review step: what the checks found and the whole report, then the shared
 *  flow review (approve, correct or reject). `review` lives in the page, so its error outlives
 *  this panel after a reload. */
export function ReviewPanel({
  run,
  step,
  review,
}: {
  run: Run
  step: Step
  review: ReturnType<typeof useReviewRun>
}) {
  const t = useT()
  const research = researchStep(run, step.node_id)?.output
  return (
    <Panel title={t('helpers.review.title')} description={t('helpers.review.lead')}>
      <Warnings text={String(step.output?.instructions ?? '')} />
      <div className="rounded-xl bg-muted/50 p-4">
        <Report
          text={String(step.output?.value ?? '')}
          sources={research?.sources}
          suggestions={research?.search_suggestions_html}
        />
      </div>
      <FlowReview runId={run.id} nodeId={step.node_id} review={review} />
    </Panel>
  )
}
