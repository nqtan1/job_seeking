import { RowMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, copyText, only } from '@/components/contextMenu'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { useDeleteItem } from './api'
import { useLibraryText } from './messages'

export type ItemTarget = { id: string; title: string }

/** Right-click on a library row: open it in the preview, copy its title, delete it. */
export function ItemMenu({
  menu,
  onOpen,
  onDeleted,
}: {
  menu: ContextMenuApi<ItemTarget>
  onOpen: (id: string) => void
  onDeleted: (id: string) => void
}) {
  const t = useT()
  const l = useLibraryText()
  const del = useDeleteItem()
  const i = menu.state?.target
  return (
    <>
      <ErrorMessage error={del.error} />
      <RowMenu
        menu={menu}
        onOpen={(x) => onOpen(x.id)}
        askDelete={l('library.delete_ask')}
        onDelete={(x) => {
          onDeleted(x.id) // close its preview first: it would ask for an item that is gone
          del.mutate(x.id, { onSuccess: () => toast(l('library.deleted')) })
        }}
        extra={only([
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
