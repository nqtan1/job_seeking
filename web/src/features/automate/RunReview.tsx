import { useId, useState } from 'react'
import { ReviewCard } from '@/components/agent/ReviewCard'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useRun, useReview } from './api'
import { useAutomateText } from './messages'

/** A run waiting at a review step: what it would pass on, and approve, edit or reject it. The value
 *  comes from the stored run, read once the step starts waiting (`at` names that moment). */
export function RunReview({ runId, nodeId, at }: { runId: string; nodeId: string; at: string }) {
  const t = useAutomateText()
  const id = useId()
  const run = useRun(runId, at)
  const review = useReview(runId)
  const [text, setText] = useState<string | null>(null)
  const step = run.data?.steps.find((s) => s.node_id === nodeId)
  const value = String(step?.output?.value ?? '')
  const decide = (decision: 'approve' | 'reject', edited?: string) =>
    review.mutate({ node_id: nodeId, decision, value: edited ?? null })
  if (run.isPending) return <Skeleton className="h-24" />
  if (review.isSuccess) return null // the stream moves the step on
  return (
    <div className="mt-2 space-y-2">
      <ErrorMessage error={run.error ?? review.error} />
      {text === null ? (
        <ReviewCard
          title={t('a.review_title')}
          summary={value}
          onApprove={() => decide('approve')}
          onEdit={() => setText(value)}
          onReject={() => decide('reject')}
        />
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            decide('approve', text)
          }}
        >
          <Label htmlFor={id}>{t('a.review_edit')}</Label>
          <Textarea id={id} rows={5} value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" loading={review.isPending}>
            {t('a.review_send')}
          </Button>
        </form>
      )}
    </div>
  )
}
