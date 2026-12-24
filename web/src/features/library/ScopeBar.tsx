import { Folder, Library, X } from 'lucide-react'
import { useId, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { type ScopeItem, useCollections, useLibrary } from './api'
import { useLibraryText } from './messages'

const CHIP =
  'inline-flex max-w-full items-center gap-1 rounded-full border border-rule bg-sheet pl-3'
const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
const MAX = 20 // as the server

type Props = {
  scope: ScopeItem[]
  onChange: (scope: ScopeItem[]) => void
  disabled?: boolean
}

/** Collections first, then the papers a title search lists, to tick. */
export function ScopePicker({ scope, onChange, disabled }: Props) {
  const t = useLibraryText()
  const [q, setQ] = useState('')
  const lib = useLibrary({ group: '', kind: 'paper', state: '', q })
  const folders = useCollections()
  const papers = lib.data?.pages.flatMap((p) => p.items) ?? []
  const shown = (folders.data ?? []).filter((c) => c.name.toLowerCase().includes(q.toLowerCase()))
  const row = (item: ScopeItem, note?: string) => {
    const on = scope.some((x) => x.id === item.id)
    return (
      <li key={item.id}>
        <label className="t-ui flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-vermilion"
            checked={on}
            disabled={disabled || (!on && scope.length >= MAX)}
            onChange={() => onChange(on ? scope.filter((x) => x.id !== item.id) : [...scope, item])}
          />
          {item.kind === 'collection' && (
            <Folder className="size-4 shrink-0 text-vermilion" aria-hidden />
          )}
          <span className="min-w-0 truncate">{item.title || t('library.untitled')}</span>
          {note && <span className="t-note ml-auto shrink-0">{note}</span>}
        </label>
      </li>
    )
  }
  return (
    <div className="space-y-2">
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label={t('library.scope.search')}
        placeholder={t('library.scope.search')}
      />
      <ErrorMessage error={lib.error ?? folders.error} />
      <ul className="relative max-h-60 divide-y divide-rule overflow-y-auto">
        {shown.map((c) =>
          row(
            { id: c.id, title: c.name, kind: 'collection' },
            t('library.scope.readable', { n: c.for_agents }),
          ),
        )}
        {papers.map((i) =>
          row(
            { id: i.id, title: i.title, kind: 'paper' },
            i.search_state === 'off' ? t('library.agents.off') : undefined,
          ),
        )}
      </ul>
      {lib.data && !papers.length && !shown.length && (
        <p className="t-note">{t('library.scope.none')}</p>
      )}
    </div>
  )
}

/** Where agents search the library (ADR 0081), set where the person works: the whole library, or the
 *  collections and papers they tick. `onOpen`: a paper's name opens it beside the work. */
export function ScopeBar({
  scope,
  onChange,
  disabled,
  onOpen,
  error,
  note,
}: Props & { onOpen?: (id: string) => void; error?: unknown; note?: string }) {
  const t = useLibraryText()
  const [open, setOpen] = useState(false)
  const picker = useId()
  const name = (p: ScopeItem) =>
    p.title || t(p.kind === 'gone' ? 'library.scope.gone' : 'library.untitled')
  return (
    <section aria-label={t('library.scope.title')} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="t-ui inline-flex items-center gap-1.5 text-soft">
          <Library className="size-3.5 shrink-0" aria-hidden />
          {t(scope.length ? 'library.scope.title' : 'library.scope.all')}
        </span>
        {scope.map((p) => (
          <span key={p.id} className={CHIP}>
            {p.kind === 'collection' && (
              <Folder className="size-3.5 shrink-0 text-vermilion" aria-hidden />
            )}
            {onOpen && (p.kind === 'paper' || p.kind === 'web') ? (
              <button
                type="button"
                onClick={() => onOpen(p.id)}
                className={`t-ui max-w-48 truncate ${FOCUS}`}
              >
                {name(p)}
              </button>
            ) : (
              <span className="t-ui max-w-48 truncate">{name(p)}</span>
            )}
            <button
              type="button"
              disabled={disabled}
              aria-label={t('library.scope.remove', { title: name(p) })}
              onClick={() => onChange(scope.filter((x) => x.id !== p.id))}
              className={`flex size-9 items-center justify-center rounded-full ${FOCUS}`}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-expanded={open}
          aria-controls={picker}
          onClick={() => setOpen(!open)}
        >
          {t(open ? 'library.scope.done' : 'library.scope.choose')}
        </Button>
      </div>
      <div id={picker} hidden={!open} className="border border-rule bg-paper p-3">
        {open && <ScopePicker scope={scope} onChange={onChange} disabled={disabled} />}
      </div>
      {note && (open || scope.length > 0) && <p className="t-note">{note}</p>}
      <ErrorMessage error={error} />
    </section>
  )
}
