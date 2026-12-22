import { useNavigate } from 'react-router'
import { ContextMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, only } from '@/components/contextMenu'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { type FlowItem, useArchiveFlow } from './api'
import { useAutomateText } from './messages'

/** Right-click on a flow: open it, its canvas, archive it (asks first, like the button). */
export function FlowMenu({
  menu,
  chosen,
  onPick,
}: {
  menu: ContextMenuApi<FlowItem>
  chosen: string
  onPick: (id: string) => void
}) {
  const t = useT()
  const a = useAutomateText()
  const navigate = useNavigate()
  const flow = menu.state?.target
  const archive = useArchiveFlow(flow?.id ?? '')
  return (
    <ContextMenu
      menu={menu}
      items={only([
        flow && { id: 'open', label: t('menu.open'), onSelect: () => onPick(flow.id) },
        flow && {
          id: 'chat',
          label: t('menu.chat_flow'),
          onSelect: () => navigate(`/chat?flow=${flow.id}`),
        },
        flow && {
          id: 'canvas',
          label: t('menu.canvas'),
          onSelect: () => navigate(`/automations/${flow.id}`),
        },
        flow && {
          id: 'archive',
          label: a('a.archive'),
          confirmLabel: a('a.archive_confirm'),
          destructive: true,
          separator: true,
          onSelect: () =>
            archive.mutate(undefined, {
              onSuccess: () => (toast(a('a.archived')), flow.id === chosen && onPick('')),
            }),
        },
      ])}
    />
  )
}
