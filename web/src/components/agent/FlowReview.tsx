import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { type useReviewRun, useRun } from '@/lib/flowRun'
import { Outcome, TextDraft } from './Draft'
import { clip, MAX_NOTE, MAX_VALUE } from './lib'
import { useAgentText } from './messages'
import { ReviewCard } from './ReviewCard'

/** A flow run stopped on a review step (ADR 0052): read what it would pass on, then approve it,
 *  correct it, or reject it with a note. The one flow review of Automate, the Inbox and the run
 *  page; `review` lives with the caller (its `onDone`, or an error shown after this is gone). */
export function FlowReview({
  runId,
  nodeId,
  review,
}: {
  runId: string
  /** The review step; without it, the step the run waits on for a review. */
  nodeId?: string
  review: ReturnType<typeof useReviewRun>
}) {
  const t = useAgentText()
  const run = useRun(runId)
  const [mode, setMode] = useState<'read' | 'edit' | 'reject'>('read')
  const sent = review.variables
  if (review.isSuccess && sent?.runId === runId && (!nodeId || sent.body.node_id === nodeId))
    return null // decided: the run moves on
  if (run.error) return <ErrorMessage error={run.error} />
  if (!run.data) return <ListSkeleton rows={3} />
  const step = run.data.steps.find(
    (s) => s.status === 'waiting' && (nodeId ? s.node_id === nodeId : s.output?.kind === 'review'),
  )
  if (!step) return <p className="t-note">{t('agent.review.gone')}</p>
  const value = String(step.output?.value ?? '')
  const send = (decision: 'approve' | 'reject', extra?: { value?: string; note?: string }) =>
    review.mutate({ runId, body: { node_id: step.node_id, decision, ...extra } })
  const edit = mode === 'edit'
  return (
    <div className="space-y-3">
      {mode === 'read' ? (
        <ReviewCard
          title={t('agent.review.title')}
          summary={clip(value)}
          pending={review.isPending}
          onApprove={() => send('approve')}
          onEdit={() => setMode('edit')}
          onReject={() => setMode('reject')}
        />
      ) : (
        <TextDraft
          key={mode}
          label={t(edit ? 'agent.review.edit_value' : 'agent.review.note')}
          initial={edit ? value : ''}
          max={edit ? MAX_VALUE : MAX_NOTE}
          rows={edit ? 10 : 3}
          confirm={t(edit ? 'agent.review.approve_edited' : 'agent.review.reject_confirm')}
          destructive={!edit}
          required={edit}
          pending={review.isPending}
          onConfirm={(text) =>
            edit
              ? send('approve', { value: text })
              : send('reject', { note: text.trim() || undefined })
          }
          onBack={() => setMode('read')}
        />
      )}
      <Outcome pending={review.isPending} error={review.error} />
    </div>
  )
}
