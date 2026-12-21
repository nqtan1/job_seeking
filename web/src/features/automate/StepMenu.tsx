import { ContextMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, only } from '@/components/contextMenu'
import { useT } from '@/i18n'
import { useAutomateText } from './messages'

export type StepTarget = { id: string; i: number }

/** Right-click on a step: edit it, move it, remove it (the same handlers as the panel and grip). */
export function StepMenu({
  menu,
  count,
  acts: { onSelect, onReorder, onRemove },
}: {
  menu: ContextMenuApi<StepTarget>
  count: number
  acts: {
    onSelect: (id: string) => void
    onReorder: (id: string, to: number) => void
    onRemove: (id: string) => void
  }
}) {
  const t = useT()
  const a = useAutomateText()
  const s = menu.state?.target
  return (
    <ContextMenu
      menu={menu}
      items={only([
        s && { id: 'edit', label: t('menu.edit'), onSelect: () => onSelect(s.id) },
        s && s.i > 0 && { id: 'up', label: a('a.up'), onSelect: () => onReorder(s.id, s.i - 1) },
        s &&
          s.i < count - 1 && {
            id: 'down',
            label: a('a.down'),
            onSelect: () => onReorder(s.id, s.i + 1),
          },
        s && {
          id: 'remove',
          label: a('a.remove'),
          destructive: true,
          separator: true,
          onSelect: () => onRemove(s.id),
        },
      ])}
    />
  )
}
