import './lib' // registers the Studio messages
import { Check, Pencil, TriangleAlert, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Panel } from '@/components/Panel'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useT } from '@/i18n'
import type { Run, Step, useReviewRun } from './api'
import { Report } from './Report'
import { researchStep } from './report'

const MAX_VALUE = 20_000 // backend flows.schemas.ReviewIn
const MAX_NOTE = 500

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

/** The text being edited, or the note of a rejection, with its confirm and back buttons. */
function Draft(props: {
  label: string
  initial: string
  max: number
  rows: number
  confirm: string
  destructive?: boolean
  required?: boolean
  pending: boolean
  onConfirm: (text: string) => void
  onBack: () => void
}) {
  const t = useT()
  const [text, setText] = useState(props.initial)
  const id = useId()
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{props.label}</Label>
      <Textarea
        id={id}
        autoFocus
        rows={props.rows}
        maxLength={props.max}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={props.pending} onClick={props.onBack}>
          {t('helpers.review.back')}
        </Button>
        <Button
          variant={props.destructive ? 'destructive' : 'default'}
          disabled={props.pending || (props.required && !text.trim())}
          onClick={() => props.onConfirm(text)}
        >
          {props.pending && <Spinner />}
          {props.confirm}
        </Button>
      </div>
    </div>
  )
}

/** A run stopped on a review step: read what the AI produced, then approve it, correct it or
 *  reject it. `review` lives in the page, so its error outlives this panel after a reload. */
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
  const [mode, setMode] = useState<'read' | 'edit' | 'reject'>('read')
  const value = String(step.output?.value ?? '')
  const research = researchStep(run, step.node_id)?.output
  const pending = review.isPending
  const decide = (decision: 'approve' | 'reject', extra?: { value?: string; note?: string }) =>
    review.mutate({ runId: run.id, body: { node_id: step.node_id, decision, ...extra } })
  return (
    <Panel title={t('helpers.review.title')} description={t('helpers.review.lead')}>
      <Warnings text={String(step.output?.instructions ?? '')} />
      {mode === 'edit' ? (
        <Draft
          label={t('helpers.review.edit_label')}
          initial={value}
          max={MAX_VALUE}
          rows={14}
          confirm={t('helpers.review.approve_edited')}
          required
          pending={pending}
          onConfirm={(text) => decide('approve', { value: text })}
          onBack={() => setMode('read')}
        />
      ) : (
        <div className="rounded-xl bg-muted/50 p-4">
          <Report
            text={value}
            sources={research?.sources}
            suggestions={research?.search_suggestions_html}
          />
        </div>
      )}
      {mode === 'reject' && (
        <Draft
          label={t('helpers.review.note_label')}
          initial=""
          max={MAX_NOTE}
          rows={3}
          confirm={t('helpers.review.reject_confirm')}
          destructive
          pending={pending}
          onConfirm={(note) => decide('reject', { note: note.trim() || undefined })}
          onBack={() => setMode('read')}
        />
      )}
      {mode === 'read' && (
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <Button disabled={pending} onClick={() => decide('approve')}>
            {pending ? <Spinner /> : <Check data-icon="inline-start" />}
            {t('helpers.review.approve')}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setMode('edit')}>
            <Pencil data-icon="inline-start" />
            {t('helpers.review.edit')}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setMode('reject')}>
            <X data-icon="inline-start" />
            {t('helpers.review.reject')}
          </Button>
        </div>
      )}
    </Panel>
  )
}
