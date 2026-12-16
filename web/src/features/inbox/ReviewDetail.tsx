import { useState } from 'react'
import { Link } from 'react-router'
import { Outcome, TextDraft } from '@/components/agent/Draft'
import { FlowReview } from '@/components/agent/FlowReview'
import { clip, MAX_NOTE } from '@/components/agent/lib'
import { ReviewCard } from '@/components/agent/ReviewCard'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { useReviewRun } from '@/lib/flowRun'
import { useDecideSession, useSessionSteps } from './api'
import { InputsDraft } from './Draft'
import { FOCUS } from './lib'
import { useInboxText } from './messages'

const LINK = `t-ui font-semibold text-vermilion hover:underline ${FOCUS}`

/** A flow run stopped on a review step: the shared flow review, and a way to its run. */
export function FlowReviewDetail({ runId, onDone }: { runId: string; onDone: () => void }) {
  const t = useInboxText()
  const review = useReviewRun(onDone)
  return (
    <div className="space-y-3">
      <p className="t-ui text-soft">{t('inbox.flow_lead')}</p>
      <FlowReview runId={runId} review={review} />
      <Link to={`/automations/runs/${runId}`} className={LINK}>
        {t('inbox.open_run')}
      </Link>
    </div>
  )
}

/** An agent session waiting at a step (Daybook work): approving runs the step and the work goes on. */
export function SessionReviewDetail({
  sessionId,
  onDone,
}: {
  sessionId: string
  onDone: () => void
}) {
  const t = useInboxText()
  const steps = useSessionSteps(sessionId)
  const decide = useDecideSession(onDone)
  const [mode, setMode] = useState<'read' | 'edit' | 'reject'>('read')
  if (steps.error) return <ErrorMessage error={steps.error} />
  if (!steps.data) return <ListSkeleton rows={3} />
  const step = steps.data.find((s) => s.state === 'waiting')
  if (!step) return <p className="t-note">{t('inbox.gone')}</p>
  const inputs = Object.entries(step.inputs)
  return (
    <div className="space-y-3">
      <p className="t-ui text-soft">{t('inbox.session_lead', { tool: step.title })}</p>
      {mode === 'read' && (
        <ReviewCard
          title={step.title}
          summary={clip(inputs.map(([k, v]) => `${k}: ${v}`).join(' · ') || t('inbox.no_inputs'))}
          reason={step.reason ?? 'needs_review'}
          pending={decide.isPending}
          onApprove={() => decide.mutate({ sessionId, decision: 'approve' })}
          onEdit={() => setMode('edit')}
          onReject={() => setMode('reject')}
        />
      )}
      {mode === 'edit' && (
        <InputsDraft
          initial={step.inputs}
          pending={decide.isPending}
          onConfirm={(edited) => decide.mutate({ sessionId, decision: 'edit', inputs: edited })}
          onBack={() => setMode('read')}
        />
      )}
      {mode === 'reject' && (
        <TextDraft
          label={t('inbox.note')}
          initial=""
          max={MAX_NOTE}
          rows={3}
          confirm={t('inbox.reject_confirm')}
          destructive
          pending={decide.isPending}
          onConfirm={(note) => decide.mutate({ sessionId, decision: 'reject', note: note.trim() })}
          onBack={() => setMode('read')}
        />
      )}
      <Outcome pending={decide.isPending} error={decide.error} />
    </div>
  )
}
