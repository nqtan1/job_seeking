import { Pencil } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { ICON_BUTTON } from '@/components/iconButton'
import { Kicker } from '@/components/type/Kicker'
import { useCollections, useForAgents, useItem, useToggleMember } from './api'
import { SearchState } from './ItemMenu'
import { isGroup, previewHeight } from './lib'
import { RenameItem } from './RenameItem'
import { ResearchThis } from './PaperSelect'
import { useLibraryText } from './messages'

// The viewer (and pdf.js behind it) loads only when an item is opened.
const Reader = lazy(() => import('@/components/reader/Reader').then((m) => ({ default: m.Reader })))

const Frame = () => (
  <div style={{ height: previewHeight() }}>
    <Skeleton className="size-full" />
  </div>
)

/** The person's switch for this paper, and where it stands. Off: nothing is embedded or searched. */
function AgentsSwitch({ id, state }: { id: string; state: string }) {
  const t = useLibraryText()
  const agents = useForAgents()
  return (
    <div>
      <label className="t-ui flex min-h-9 items-center gap-2">
        <input
          type="checkbox"
          checked={state !== 'off'}
          disabled={agents.isPending}
          onChange={(e) => agents.mutate({ document_ids: [id], on: e.target.checked })}
          className="size-4 accent-vermilion"
        />
        {t('library.agents.switch')}
      </label>
      {state === 'ready' && <p className="t-note">{t('library.agents.ready')}</p>}
      {state === 'off' && <p className="t-note">{t('library.agents.off_why')}</p>}
      <ErrorMessage error={agents.error} />
    </div>
  )
}

/** The chosen item: its title, the Reader in a frame (page as wide as the column), and its collections. */
export function Preview({ docId, page }: { docId: string; page: number }) {
  const t = useLibraryText()
  const item = useItem(docId)
  const cols = useCollections()
  const toggle = useToggleMember()
  const [renaming, setRenaming] = useState('') // the id: another item opens with its title
  if (item.error) return <ErrorMessage error={item.error} />
  if (!item.data) return <Frame />
  const d = item.data
  return (
    <div className="space-y-3">
      <div>
        <Kicker group={isGroup(d.group) ? d.group : undefined}>
          {t(`library.kind.${d.kind as 'paper' | 'web'}`)}
          {isGroup(d.group) && ` · ${t(`library.group.${d.group}`)}`}
        </Kicker>
        {renaming === d.id ? (
          <RenameItem item={d} onDone={() => setRenaming('')} />
        ) : (
          <div className="flex items-start gap-1">
            <h2 className="t-display-m min-w-0 break-words">{d.title || t('library.untitled')}</h2>
            <button
              type="button"
              aria-label={t('library.rename')}
              onClick={() => setRenaming(d.id)}
              className={ICON_BUTTON}
            >
              <Pencil className="size-4" aria-hidden />
            </button>
          </div>
        )}
      </div>
      {d.search_state && <AgentsSwitch id={d.id} state={d.search_state} />}
      {d.search_state !== 'off' && (
        <>
          <SearchState item={{ ...d, title: d.title ?? '' }} />
          <ResearchThis paper={{ id: d.id, title: d.title ?? '' }} />
        </>
      )}
      <Suspense fallback={<Frame />}>
        <Reader
          docId={d.id}
          cite={page ? { page, boxes: [] } : undefined}
          mode="preview"
          height={previewHeight()}
        />
      </Suspense>
      {cols.data && cols.data.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="t-caps text-soft">{t('library.in_collections')}</legend>
          {cols.data.map((c) => {
            const member = d.collection_ids.includes(c.id)
            return (
              <label key={c.id} className="t-ui flex min-h-9 items-center gap-2">
                <input
                  type="checkbox"
                  checked={member}
                  disabled={toggle.isPending}
                  onChange={() => toggle.mutate({ collectionId: c.id, docId: d.id, member })}
                  className="size-4 accent-vermilion"
                />
                {c.name}
              </label>
            )
          })}
        </fieldset>
      )}
      <ErrorMessage error={toggle.error} />
    </div>
  )
}
