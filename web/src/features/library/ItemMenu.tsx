import { RowMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, copyText, only } from '@/components/contextMenu'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { Button } from '@/components/ui/button'
import { useDeleteItem, useForAgents, useRetryIndex } from './api'
import type { State } from './lib'
import { useLibraryText } from './messages'

export type ItemTarget = {
  id: string
  title: string
  search_state: State | null
  search_error?: string | null
}

/** Why the agents cannot search this paper, and the way out. Nothing for one they can. */
export function SearchState({ item }: { item: ItemTarget }) {
  const t = useLibraryText()
  const common = useT()
  const retry = useRetryIndex()
  if (item.search_state === 'pending')
    return <p className="t-note">{t('library.search.pending')}</p>
  if (item.search_state === 'no_text')
    return <p className="t-note">{t('library.search.no_text')}</p>
  if (item.search_state !== 'failed') return null
  return (
    <div className="flex flex-wrap items-center gap-x-2">
      <p className="t-note">
        {item.search_error === 'quota_exceeded'
          ? common('err.quota_exceeded')
          : t('library.search.failed')}
      </p>
      <Button
        variant="link"
        size="sm"
        className="px-0"
        disabled={retry.isPending}
        aria-label={t('library.search.retry_named', {
          title: item.title || t('library.untitled'),
        })}
        onClick={() =>
          retry.mutate(item.id, { onSuccess: () => toast(t('library.search.retrying')) })
        }
      >
        {t('library.search.retry')}
      </Button>
      <ErrorMessage error={retry.error} />
    </div>
  )
}

/** Right-click on a library row: open it in the preview, rename it, let the agents read it or
 *  not, copy its title, delete it. */
export function ItemMenu({
  menu,
  onOpen,
  onRename,
  onDeleted,
}: {
  menu: ContextMenuApi<ItemTarget>
  onOpen: (id: string) => void
  onRename: (id: string) => void
  onDeleted: (id: string) => void
}) {
  const t = useT()
  const l = useLibraryText()
  const del = useDeleteItem()
  const retry = useRetryIndex()
  const agents = useForAgents()
  const i = menu.state?.target
  const off = i?.search_state === 'off'
  return (
    <>
      <ErrorMessage error={del.error ?? retry.error ?? agents.error} />
      <RowMenu
        menu={menu}
        onOpen={(x) => onOpen(x.id)}
        askDelete={l('library.delete_ask')}
        onDelete={(x) => {
          onDeleted(x.id) // close its preview first: it would ask for an item that is gone
          del.mutate(x.id, { onSuccess: () => toast(l('library.deleted')) })
        }}
        extra={only([
          i && { id: 'rename', label: l('library.rename'), onSelect: () => onRename(i.id) },
          i?.search_state === 'failed' && {
            id: 'retry',
            label: l('library.search.retry'),
            onSelect: () =>
              retry.mutate(i.id, { onSuccess: () => toast(l('library.search.retrying')) }),
          },
          !!i?.search_state && {
            id: 'agents',
            label: l(off ? 'library.agents.let' : 'library.agents.stop'),
            onSelect: () => agents.mutate({ document_ids: [i.id], on: off }),
          },
          i && {
            id: 'title',
            label: t('menu.copy_title'),
            onSelect: () =>
              copyText(i.title || l('library.untitled'), () => toast(t('menu.copied'))),
          },
        ])}
      />
    </>
  )
}
