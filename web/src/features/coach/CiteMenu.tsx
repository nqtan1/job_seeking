import { ContextMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, copyText, only } from '@/components/contextMenu'
import { useT } from '@/i18n'
import { safeLink } from '@/lib/links'
import { toast } from '@/lib/toast'
import type { Citation } from './api'

export type CiteTarget = { c: Citation; open: () => void }

/** Right-click on a source: show it in the pane, open its page, copy its link. */
export function CiteMenu({ menu }: { menu: ContextMenuApi<CiteTarget> }) {
  const t = useT()
  const s = menu.state?.target
  const link = s && safeLink(s.c.uri)
  return (
    <ContextMenu
      menu={menu}
      items={only([
        s && { id: 'pane', label: t('menu.open_pane'), onSelect: s.open },
        link && {
          id: 'page',
          label: t('coach.pane.open_page'),
          onSelect: () => window.open(link, '_blank', 'noopener,noreferrer'),
        },
        link && {
          id: 'link',
          label: t('menu.copy_link'),
          onSelect: () => copyText(link, () => toast(t('menu.copied'))),
        },
      ])}
    />
  )
}
