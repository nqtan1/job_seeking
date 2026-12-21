import { ContextMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, copyText, only } from '@/components/contextMenu'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { useLibraryText } from './messages'

export type ItemTarget = { id: string; title: string }

/** Right-click on a library row: open it in the preview, copy its title. */
export function ItemMenu({
  menu,
  onOpen,
}: {
  menu: ContextMenuApi<ItemTarget>
  onOpen: (id: string) => void
}) {
  const t = useT()
  const l = useLibraryText()
  const i = menu.state?.target
  return (
    <ContextMenu
      menu={menu}
      items={only([
        i && { id: 'open', label: t('menu.open'), onSelect: () => onOpen(i.id) },
        i && {
          id: 'title',
          label: t('menu.copy_title'),
          onSelect: () => copyText(i.title || l('library.untitled'), () => toast(t('menu.copied'))),
        },
      ])}
    />
  )
}
