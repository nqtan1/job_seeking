import { useId, useState } from 'react'
import { ReviewCard } from '@/components/agent/ReviewCard'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useDecide, useSteps } from './api'
import { useStepName, useWorkText } from './messages'

/** The step waiting for the person: what it would do (its tool and inputs, read once it waits),
 *  then approve, edit its inputs, or reject it with a note. The stream moves the session on. */
export function SessionReview({ sessionId, stepId }: { sessionId: string; stepId: string }) {
  const t = useWorkText()
  const name = useStepName()
  const id = useId()
  const steps = useSteps(sessionId, stepId)
  const decide = useDecide(sessionId)
  const [mode, setMode] = useState<'edit' | 'reject' | null>(null)
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  if (steps.isPending) return <Skeleton className="h-24" />
  if (decide.isSuccess) return null
  const step = steps.data?.find((s) => s.id === stepId)
  const given = Object.entries(step?.inputs ?? {})
  const summary = t('work.review_summary', {
    tool: name(step?.title ?? '', step?.tool_id ?? null),
    inputs: given.map(([k, v]) => `${k}: ${v}`).join('; ') || t('work.review_nothing'),
  })
  const cancel = (
    <Button type="button" variant="ghost" onClick={() => setMode(null)}>
      {t('work.cancel')}
    </Button>
  )
  return (
    <div className="space-y-2">
      <ErrorMessage error={steps.error ?? decide.error} />
      {mode === null ? (
        <ReviewCard
          title={t('work.review_title')}
          summary={summary}
          reason={step?.reason ?? 'needs_review'}
          onApprove={() => decide.mutate({ kind: 'approve' })}
          onEdit={() => {
            setInputs(step?.inputs ?? {})
            setMode('edit')
          }}
          onReject={() => setMode('reject')}
        />
      ) : mode === 'edit' ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            const list = Object.entries(inputs).map(([n, value]) => ({ name: n, value }))
            decide.mutate({ kind: 'edit', inputs: list })
          }}
        >
          {given.map(([k]) => (
            <div key={k}>
              <Label htmlFor={`${id}-${k}`}>{k}</Label>
              <Input
                id={`${id}-${k}`}
                value={inputs[k] ?? ''}
                onChange={(e) => setInputs({ ...inputs, [k]: e.target.value })}
              />
            </div>
          ))}
          <div className="flex gap-2">
            <Button type="submit" loading={decide.isPending}>
              {t('work.edit_send')}
            </Button>
            {cancel}
          </div>
        </form>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            decide.mutate({ kind: 'reject', note: note.trim() })
          }}
        >
          <Label htmlFor={id}>{t('work.reject_note')}</Label>
          <Textarea id={id} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" loading={decide.isPending}>
              {t('work.reject_send')}
            </Button>
            {cancel}
          </div>
        </form>
      )}
    </div>
  )
}
