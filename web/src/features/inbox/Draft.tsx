import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useInboxText } from './messages'

/** A small form under a review: its fields, then confirm and back. */
function Frame(props: {
  confirm: string
  destructive?: boolean
  disabled?: boolean
  pending: boolean
  onSubmit: () => void
  onBack: () => void
  children: ReactNode
}) {
  const t = useInboxText()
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
          {t('inbox.back')}
        </Button>
      </div>
    </form>
  )
}

/** One text to write: the reviewed text to correct, or the note of a rejection. */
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
    <Frame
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
    </Frame>
  )
}

/** What a session's waiting step gives its tool, one field per input, to change before approving. */
export function InputsDraft(props: {
  initial: Record<string, string>
  pending: boolean
  onConfirm: (inputs: { name: string; value: string }[]) => void
  onBack: () => void
}) {
  const t = useInboxText()
  const [values, setValues] = useState(props.initial)
  const id = useId()
  return (
    <Frame
      confirm={t('inbox.approve_edited')}
      pending={props.pending}
      onSubmit={() =>
        props.onConfirm(Object.entries(values).map(([name, value]) => ({ name, value })))
      }
      onBack={props.onBack}
    >
      {Object.keys(values).length === 0 && <p className="t-note">{t('inbox.no_inputs')}</p>}
      {Object.entries(values).map(([name, value], i) => (
        <div key={name} className="space-y-1">
          <Label htmlFor={`${id}-${i}`}>{name}</Label>
          <Input
            id={`${id}-${i}`}
            autoFocus={i === 0}
            value={value}
            onChange={(e) => setValues({ ...values, [name]: e.target.value })}
          />
        </div>
      ))}
    </Frame>
  )
}
