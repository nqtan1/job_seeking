import { Check, X } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { ErrorMessage } from './ErrorMessage'
import { ICON_BUTTON } from './iconButton'

/** A name changed where it is shown (Enter saves, Escape cancels; an empty name changes nothing). */
export function RenameForm({
  name,
  labels,
  max,
  save,
  onDone,
}: {
  name: string
  labels: { field: string; save: string; cancel: string }
  max: number
  save: {
    mutate: (name: string, options: { onSuccess: () => void }) => void
    isPending: boolean
    error: unknown
  }
  onDone: () => void
}) {
  const [text, setText] = useState(name)
  return (
    <form
      className="min-w-0 flex-1 space-y-1"
      onSubmit={(e) => {
        e.preventDefault()
        const next = text.trim()
        if (!next || next === name) return onDone()
        save.mutate(next, { onSuccess: onDone })
      }}
    >
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          aria-label={labels.field}
          value={text}
          maxLength={max}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onDone()}
        />
        <button
          type="submit"
          aria-label={labels.save}
          className={ICON_BUTTON}
          disabled={save.isPending}
        >
          <Check className="size-4" aria-hidden />
        </button>
        <button type="button" aria-label={labels.cancel} onClick={onDone} className={ICON_BUTTON}>
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <ErrorMessage error={save.error} />
    </form>
  )
}
