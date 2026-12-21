import { useLocation, useNavigate } from 'react-router'
import { ContextMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, only } from '@/components/contextMenu'
import { useT } from '@/i18n'
import { type useChats, useDeleteConversation } from './api'

export type ChatTarget = NonNullable<ReturnType<typeof useChats>['data']>[number]

/** Right-click on a chat: open it, delete it (asks first, like "Delete chat"). */
export function ChatMenu({
  menu,
  onPick,
}: {
  menu: ContextMenuApi<ChatTarget>
  onPick?: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const here = useLocation().pathname
  const del = useDeleteConversation()
  const c = menu.state?.target
  return (
    <ContextMenu
      menu={menu}
      items={only([
        c && {
          id: 'open',
          label: t('menu.open'),
          onSelect: () => (navigate(`/chat/${c.id}`), onPick?.()),
        },
        c && {
          id: 'delete',
          label: t('coach.delete'),
          confirmLabel: t('coach.delete.confirm'),
          destructive: true,
          separator: true,
          onSelect: () =>
            del.mutate(c.id, { onSuccess: () => here === `/chat/${c.id}` && navigate('/chat') }),
        },
      ])}
    />
  )
}
