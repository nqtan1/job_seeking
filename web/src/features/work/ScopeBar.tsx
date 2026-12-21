import { X } from 'lucide-react'
import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLibrary } from '@/features/library/api'
import { type ScopeItem, useSetScope, type Work } from './api'
import { useWorkText } from './messages'

const CHIP =
  'inline-flex max-w-full items-center gap-1 rounded-full border border-rule bg-sheet pl-3'
const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** The papers a library search lists, to tick (search over the library, first page of results). */
function Picker({ scope, onToggle }: { scope: ScopeItem[]; onToggle: (p: ScopeItem) => void }) {
  const t = useWorkText()
  const [q, setQ] = useState('')
  const lib = useLibrary({ group: '', kind: '', q })
  const items = lib.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <div className="space-y-2 border border-rule bg-paper p-3">
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label={t('work.search_papers')}
        placeholder={t('work.search_papers')}
      />
      <ErrorMessage error={lib.error} />
      <ul className="max-h-60 divide-y divide-rule overflow-y-auto">
        {items.map((i) => (
          <li key={i.id}>
            <label className="t-ui flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-vermilion"
                checked={scope.some((p) => p.document_id === i.id)}
                onChange={() => onToggle({ document_id: i.id, title: i.title })}
              />
              <span className="min-w-0 truncate">{i.title || t('work.untitled')}</span>
            </label>
          </li>
        ))}
      </ul>
      {lib.data && !items.length && <p className="t-note">{t('work.no_papers')}</p>}
    </div>
  )
}

/** "Papers" under the header: what the agent searches, set inside the conversation window.
 *  Chips remove a paper; "Add papers" opens a search with tick boxes; empty = the whole library. */
export function ScopeBar({ work, onOpen }: { work: Work; onOpen: (documentId: string) => void }) {
  const t = useWorkText()
  const set = useSetScope(work.id)
  const [open, setOpen] = useState(false)
  const scope = work.scope
  const showing = scope.length > 0 || open // no papers chosen: only a quiet "+ Add papers"
  const toggle = (p: ScopeItem) =>
    set.mutate(
      scope.some((x) => x.document_id === p.document_id)
        ? scope.filter((x) => x.document_id !== p.document_id)
        : [...scope, p],
    )
  return (
    <section aria-label={t('work.papers')} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {showing && <span className="t-caps text-soft">{t('work.papers')}</span>}
        {scope.map((p) => (
          <span key={p.document_id} className={CHIP}>
            <button
              type="button"
              onClick={() => onOpen(p.document_id)}
              className={`t-ui max-w-48 truncate ${FOCUS}`}
            >
              {p.title || t('work.untitled')}
            </button>
            <button
              type="button"
              aria-label={t('work.remove_paper', { title: p.title || t('work.untitled') })}
              onClick={() => toggle(p)}
              className={`flex size-9 items-center justify-center rounded-full ${FOCUS}`}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        ))}
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('work.done_adding') : `+ ${t('work.add_papers')}`}
        </Button>
      </div>
      {open && <Picker scope={scope} onToggle={toggle} />}
      {showing && <p className="t-note">{t('work.scope_note')}</p>}
      <ErrorMessage error={set.error} />
    </section>
  )
}
