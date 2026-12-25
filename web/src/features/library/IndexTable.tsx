import { useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { cn } from 'cn'
import { MenuButton } from '@/components/ContextMenu'
import { type ContextMenuApi, useContextMenu } from '@/components/contextMenu'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { type Filters, useGraph, useLibrary } from './api'
import { RowState } from './IndexStatus'
import { RenameItem } from './RenameItem'
import { ItemMenu, type ItemTarget, SearchState } from './ItemMenu'
import { DOT, isGroup } from './lib'
import { PaperCheck } from './PaperSelect'
import type { Paper } from './research'
import { useLibraryText } from './messages'

function GroupDot({ group }: { group: string | null }) {
  const t = useLibraryText()
  return isGroup(group) ? (
    <>
      <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', DOT[group])} />
      <span className="sr-only">{t(`library.group.${group}`)}</span>
    </>
  ) : (
    <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-rule" />
  )
}

const target = (i: Omit<ItemTarget, 'title'> & { title: string | null }): ItemTarget => ({
  id: i.id,
  title: i.title ?? '',
  search_state: i.search_state,
  search_error: i.search_error,
})

/** The title (it opens the item), its menu, and what is wrong with it for the agents. */
function TitleCell({
  item,
  group,
  menu,
  onOpen,
  renaming,
  onRenamed,
}: {
  item: ItemTarget
  group: string | null
  menu: ContextMenuApi<ItemTarget>
  onOpen: (id: string) => void
  renaming: boolean
  onRenamed: () => void
}) {
  const t = useLibraryText()
  if (renaming)
    return (
      <td className="py-1 pr-2">
        <RenameItem item={item} onDone={onRenamed} />
      </td>
    )
  return (
    <td className="py-1 pr-2">
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => onOpen(item.id)}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-(--control-radius) text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          <span className="hidden @sm:inline-flex">
            <GroupDot group={group} />
          </span>
          <span className="t-body min-w-0 line-clamp-2 break-words">
            {item.title || t('library.untitled')}
          </span>
        </button>
        <MenuButton menu={menu} target={item} />
      </div>
      {(item.search_state === 'failed' || item.search_state === 'no_text') && (
        <SearchState item={item} />
      )}
    </td>
  )
}

function Head() {
  const t = useLibraryText()
  return (
    <thead>
      <tr className="t-caps border-b-2 border-ink text-soft">
        <th scope="col" className="w-9 py-2">
          <span className="sr-only">{t('library.col.pick')}</span>
        </th>
        <th scope="col" className="py-2 pr-2 font-semibold">
          {t('library.col.title')}
        </th>
        <th scope="col" className="w-26 py-2 font-semibold @sm:w-34">
          {t('library.col.agents')}
        </th>
        <th scope="col" className="hidden w-24 px-2 py-2 font-semibold @lg:table-cell">
          {t('library.col.kind')}
        </th>
        <th scope="col" className="hidden w-28 py-2 pl-2 font-semibold @xl:table-cell">
          {t('library.col.added')}
        </th>
      </tr>
    </thead>
  )
}

/** The index: one row per item (title, kind, group dot, added date). Choosing a row opens it in the preview. */
export function IndexTable({
  filters,
  doc,
  onOpen,
  onDeleted,
  picked,
  onPick,
}: {
  filters: Filters
  doc: string
  onOpen: (id: string) => void
  onDeleted: (id: string) => void
  picked: Paper[]
  onPick: (p: Paper) => void
}) {
  const t = useLibraryText()
  const { lang } = useI18n()
  const q = useLibrary(filters)
  const graph = useGraph().data // once: each user of it keeps its own timer
  const menu = useContextMenu<ItemTarget>((a, b) => a.id === b.id)
  const [renaming, setRenaming] = useState('')
  if (q.error) return <ErrorMessage error={q.error} />
  if (!q.data) return <ListSkeleton rows={5} />
  const items = q.data.pages.flatMap((p) => p.items)
  const filtered = filters.group || filters.kind || filters.state || filters.q
  if (!items.length)
    return (
      <EmptyState
        icon={FolderOpen}
        title={t(filtered ? 'library.no_match' : 'library.empty')}
        description={t(filtered ? 'library.no_match_hint' : 'library.empty_hint')}
      />
    )
  return (
    <div className="@container space-y-3">
      <table
        aria-label={t('library.index')}
        className="t-ui w-full table-fixed border-collapse text-left"
      >
        <Head />
        <tbody>
          {items.map((i) => (
            <tr
              key={i.id}
              {...menu.rowProps(target(i))}
              aria-current={i.id === doc || undefined}
              className={cn('group border-b border-rule', i.id === doc && 'bg-sheet')}
            >
              <td className="py-1">
                <PaperCheck
                  paper={{ id: i.id, title: i.title ?? '' }}
                  on={picked.some((p) => p.id === i.id)}
                  onChange={() => onPick({ id: i.id, title: i.title ?? '' })}
                />
              </td>
              <TitleCell
                item={target(i)}
                group={i.group}
                menu={menu}
                onOpen={onOpen}
                renaming={renaming === i.id}
                onRenamed={() => setRenaming('')}
              />
              <td className="py-1">
                <RowState item={target(i)} graph={graph} />
              </td>
              <td className="hidden px-2 py-1 whitespace-nowrap text-soft @lg:table-cell">
                {t(`library.kind.${i.kind as 'paper' | 'web'}`)}
              </td>
              <td className="hidden py-1 pl-2 whitespace-nowrap text-soft @xl:table-cell">
                {new Date(i.created_at).toLocaleDateString(lang)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ItemMenu menu={menu} onOpen={onOpen} onRename={setRenaming} onDeleted={onDeleted} />
      {q.hasNextPage && (
        <Button variant="outline" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
          {t('library.more')}
        </Button>
      )}
    </div>
  )
}
