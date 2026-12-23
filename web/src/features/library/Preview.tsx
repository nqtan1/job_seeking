import { lazy, Suspense } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { useCollections, useItem, useToggleMember } from './api'
import { SearchState } from './ItemMenu'
import { isGroup, PREVIEW_HEIGHT } from './lib'
import { ResearchThis } from './PaperSelect'
import { useLibraryText } from './messages'

// The viewer (and pdf.js behind it) loads only when an item is opened.
const Reader = lazy(() => import('@/components/reader/Reader').then((m) => ({ default: m.Reader })))

const Frame = () => (
  <div style={{ height: PREVIEW_HEIGHT }}>
    <Skeleton className="size-full" />
  </div>
)

/** The chosen item: its title, the Reader in a fixed-height frame (whole page), and its collections. */
export function Preview({ docId, page }: { docId: string; page: number }) {
  const t = useLibraryText()
  const item = useItem(docId)
  const cols = useCollections()
  const toggle = useToggleMember()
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
        <h2 className="t-display-m break-words">{d.title || t('library.untitled')}</h2>
      </div>
      <SearchState item={{ id: d.id, title: d.title ?? '', search_state: d.search_state }} />
      <ResearchThis paper={{ id: d.id, title: d.title ?? '' }} />
      <Suspense fallback={<Frame />}>
        <Reader
          docId={d.id}
          cite={page ? { page, boxes: [] } : undefined}
          mode="fit"
          height={PREVIEW_HEIGHT}
          kind={d.kind === 'web' ? 'web' : 'pdf'}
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
