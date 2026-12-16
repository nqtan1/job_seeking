import { useState } from 'react'
import { Link } from 'react-router'
import { ReviewCard } from '@/components/agent/ReviewCard'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { useDecideFlow, useDecideSession, useRun, useSessionSteps, type SessionReview } from './api'
import { InputsDraft, TextDraft } from './Draft'
import { clip, FOCUS } from './lib'
import { useInboxText } from './messages'

const MAX_VALUE = 20_000 // backend flows.schemas.ReviewIn.value
const MAX_NOTE = 500 // backend flows ReviewIn.note and work ReviewReject.note
const LINK = `t-ui font-semibold text-vermilion hover:underline ${FOCUS}`

type Mode = 'read' | 'edit' | 'reject'

/** While the decision is sent, and if the server refused it. */
function Outcome({ pending, error }: { pending: boolean; error: unknown }) {
  const t = useInboxText()
  return pending ? (
    <p role="status" className="t-ui text-soft">
      {t('inbox.sending')}
    </p>
  ) : (
    <ErrorMessage error={error} />
  )
}

/** A flow run stopped on a review step (ADR 0052): read the text, then approve, correct or reject it. */
export function FlowReview({ runId, onDone }: { runId: string; onDone: () => void }) {
  const t = useInboxText()
  const run = useRun(runId)
  const decide = useDecideFlow(onDone)
  const [mode, setMode] = useState<Mode>('read')
  if (run.error) return <ErrorMessage error={run.error} />
  if (!run.data) return <ListSkeleton rows={3} />
  const step = run.data.steps.find((s) => s.status === 'waiting' && s.output?.kind === 'review')
  if (!step) return <p className="t-note">{t('inbox.gone')}</p>
  const value = String(step.output?.value ?? '')
  const send = (decision: 'approve' | 'reject', extra?: { value?: string; note?: string }) =>
    decide.mutate({ runId, body: { node_id: step.node_id, decision, ...extra } })
  return (
    <div className="space-y-3">
      <p className="t-ui text-soft">{t('inbox.flow_lead')}</p>
      {mode === 'read' ? (
        <ReviewCard
          title={t('inbox.kind.review')}
          summary={clip(value)}
          onApprove={() => send('approve')}
          onEdit={() => setMode('edit')}
          onReject={() => setMode('reject')}
        />
      ) : (
        <TextDraft
          key={mode}
          label={t(mode === 'edit' ? 'inbox.edit_value' : 'inbox.note')}
          initial={mode === 'edit' ? value : ''}
          max={mode === 'edit' ? MAX_VALUE : MAX_NOTE}
          rows={mode === 'edit' ? 10 : 3}
          confirm={t(mode === 'edit' ? 'inbox.approve_edited' : 'inbox.reject_confirm')}
          destructive={mode === 'reject'}
          required={mode === 'edit'}
          pending={decide.isPending}
          onConfirm={(text) =>
            mode === 'edit'
              ? send('approve', { value: text })
              : send('reject', { note: text.trim() || undefined })
          }
          onBack={() => setMode('read')}
        />
      )}
      <Outcome pending={decide.isPending} error={decide.error} />
      <Link to={`/automations/runs/${runId}`} className={LINK}>
        {t('inbox.open_run')}
      </Link>
    </div>
  )
}

/** An agent session waiting at a step (Daybook work): approving runs the step and the work goes on. */
export function SessionReviewDetail({
  review,
  onDone,
}: {
  review: SessionReview
  onDone: () => void
}) {
  const t = useInboxText()
  const sessionId = review.session.id
  const steps = useSessionSteps(sessionId)
  const decide = useDecideSession(onDone)
  const [mode, setMode] = useState<Mode>('read')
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
          reason={step.reason ?? review.session.reason ?? 'needs_review'}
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
