import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useAgentText } from './messages'

/** A small form under a review: its fields, then confirm and back. */
export function DraftFrame(props: {
  confirm: string
  destructive?: boolean
  disabled?: boolean
  pending: boolean
  onSubmit: () => void
  onBack: () => void
  children: ReactNode
}) {
  const t = useAgentText()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    props.onSubmit()
  }
  return (
    <form onSubmit={submit} className="space-y-3 border-l-2 border-ink pl-4">
      {props.children}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={props.destructive ? 'destructive' : 'default'}
          loading={props.pending}
          disabled={props.disabled}
        >
          {props.confirm}
        </Button>
        <Button type="button" variant="ghost" disabled={props.pending} onClick={props.onBack}>
          {t('agent.review.back')}
        </Button>
      </div>
    </form>
  )
}

/** One text to write: the reviewed text to correct, or the note of a rejection (`max` from
 *  `MAX_VALUE` / `MAX_NOTE`, the server's limits). */
export function TextDraft(props: {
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
  const [text, setText] = useState(props.initial)
  const id = useId()
  return (
    <DraftFrame
      confirm={props.confirm}
      destructive={props.destructive}
      disabled={props.required && !text.trim()}
      pending={props.pending}
      onSubmit={() => props.onConfirm(text)}
      onBack={props.onBack}
    >
      <Label htmlFor={id}>{props.label}</Label>
      <Textarea
        id={id}
        autoFocus
        rows={props.rows}
        maxLength={props.max}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="t-body"
      />
    </DraftFrame>
  )
}

/** While a decision is sent, and if the server refused it. */
export function Outcome({ pending, error }: { pending: boolean; error: unknown }) {
  const t = useAgentText()
  return pending ? (
    <p role="status" className="t-ui text-soft">
      {t('agent.review.sending')}
    </p>
  ) : (
    <ErrorMessage error={error} />
  )
}
