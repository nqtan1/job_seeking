import { useState } from 'react'
import { useT } from '@/i18n'
import { type Tool, toolText } from '@/lib/tools'
import { ACT } from './lib'
import { useAutomateText } from './messages'

/** "Add a step": the tools that are on, as a list of buttons (keyboard first, no drag). */
export function AddStep({ tools, onAdd }: { tools: Tool[]; onAdd: (tool: string) => void }) {
  const t = useAutomateText()
  const tt = useT()
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        className={ACT}
        aria-expanded={open}
        aria-controls="automate-add"
        onClick={() => setOpen(!open)}
      >
        {open ? t('a.add_close') : `+ ${t('a.add')}`}
      </button>
      {open && (
        <ul
          id="automate-add"
          aria-label={t('a.add')}
          className="divide-y divide-rule border-y border-ink bg-sheet"
        >
          {tools.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                className="t-body min-h-11 w-full px-3 text-left outline-offset-2 hover:bg-paper focus-visible:outline-2 focus-visible:outline-vermilion"
                onClick={() => {
                  onAdd(x.id)
                  setOpen(false)
                }}
              >
                {toolText(tt, x.id, 'name')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
