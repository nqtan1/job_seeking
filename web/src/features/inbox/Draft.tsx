import { useId, useState } from 'react'
import { DraftFrame } from '@/components/agent/Draft'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useInboxText } from './messages'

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
    <DraftFrame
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
    </DraftFrame>
  )
}
