import { Check, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Input } from '@/components/ui/input'
import { usePatchName } from './api'
import { useAgentsText } from './messages'

const ICON =
  'grid size-8 place-items-center rounded-(--control-radius) text-soft outline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-vermilion'

/** The agent's name, changeable where it is shown: the pencil turns it into a field (Enter saves,
 *  Escape cancels). The name is the label everywhere; the agent's work and history stay as they are. */
export function RenameAgent({ id, name }: { id: string; name: string }) {
  const t = useAgentsText()
  const save = usePatchName(id)
  const [text, setText] = useState<string>()
  const done = () => setText(undefined)
  const submit = () => {
    const next = (text ?? '').trim()
    if (!next || next === name) return done()
    save.mutate(next, { onSuccess: done })
  }
  if (text === undefined)
    return (
      <div className="flex items-center gap-1">
        <h2 id="agent-title" className="t-display-m break-words">
          {name}
        </h2>
        <button
          type="button"
          aria-label={t('agents.rename')}
          onClick={() => setText(name)}
          className={ICON}
        >
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>
    )
  return (
    <form
      className="space-y-1"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          aria-label={t('agents.rename_label')}
          value={text}
          maxLength={80}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && done()}
        />
        <button
          type="submit"
          aria-label={t('agents.rename_save')}
          className={ICON}
          disabled={save.isPending}
        >
          <Check className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-label={t('agents.rename_cancel')}
          onClick={done}
          className={ICON}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <ErrorMessage error={save.error} />
    </form>
  )
}
