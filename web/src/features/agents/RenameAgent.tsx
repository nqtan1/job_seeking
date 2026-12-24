import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { ICON_BUTTON } from '@/components/iconButton'
import { RenameForm } from '@/components/RenameForm'
import { usePatchName } from './api'
import { useAgentsText } from './messages'

/** The agent's name, changeable where it is shown: the pencil turns it into a field. The name is the
 *  label everywhere; the agent's work and history stay as they are. */
export function RenameAgent({ id, name }: { id: string; name: string }) {
  const t = useAgentsText()
  const save = usePatchName(id)
  const [editing, setEditing] = useState(false)
  if (editing)
    return (
      <RenameForm
        name={name}
        max={80}
        save={save}
        onDone={() => setEditing(false)}
        labels={{
          field: t('agents.rename_label'),
          save: t('agents.rename_save'),
          cancel: t('agents.rename_cancel'),
        }}
      />
    )
  return (
    <div className="flex items-center gap-1">
      <h2 id="agent-title" className="t-display-m break-words">
        {name}
      </h2>
      <button
        type="button"
        aria-label={t('agents.rename')}
        onClick={() => setEditing(true)}
        className={ICON_BUTTON}
      >
        <Pencil className="size-4" aria-hidden />
      </button>
    </div>
  )
}
