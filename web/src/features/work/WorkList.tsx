import { Link, useNavigate } from 'react-router'
import { MenuButton, RowMenu } from '@/components/ContextMenu'
import { copyText, only, useContextMenu } from '@/components/contextMenu'
import { StatusBadge } from '@/components/StatusBadge'
import { useI18n, useT } from '@/i18n'
import { toast } from '@/lib/toast'
import type { components } from '@/lib/api/schema'
import { useDeleteWork } from './api'
import { DeleteError } from './DeleteError'
import { useWorkText } from './messages'

type WorkItem = components['schemas']['WorkOut']

/** The works, one row each; right click (or the "..." button) offers Open, Copy title and Delete. */
export function WorkList({ items }: { items: WorkItem[] }) {
  const t = useWorkText()
  const common = useT()
  const { lang } = useI18n()
  const navigate = useNavigate()
  const menu = useContextMenu<WorkItem>()
  const del = useDeleteWork()
  const cur = menu.state?.target
  return (
    <>
      <ul aria-label={t('work.list')} className="divide-y divide-rule border-y border-rule">
        {items.map((w) => (
          <li key={w.id} {...menu.rowProps(w)} className="group flex items-center">
            <Link
              to={`/work/${w.id}`}
              className="flex min-h-11 min-w-0 flex-1 items-baseline gap-3 py-1.5 outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion"
            >
              <span className="t-body flex-1 text-ink">{w.title}</span>
              {w.group && <span className="t-ui hidden text-soft sm:inline">{w.group}</span>}
              <StatusBadge tone={w.status === 'open' ? 'info' : 'neutral'}>
                {t(`work.status.${w.status}`)}
              </StatusBadge>
              <span className="t-ui hidden text-soft sm:inline">
                {new Date(w.created_at).toLocaleDateString(lang)}
              </span>
            </Link>
            <MenuButton menu={menu} target={w} />
          </li>
        ))}
      </ul>
      <DeleteError error={del.error} />
      <RowMenu
        menu={menu}
        onOpen={(w) => navigate(`/work/${w.id}`)}
        onDelete={(w) => del.mutate(w.id, { onSuccess: () => toast(t('work.deleted')) })}
        extra={only([
          cur && {
            id: 'title',
            label: common('menu.copy_title'),
            onSelect: () => copyText(cur.title, () => toast(common('menu.copied'))),
          },
        ])}
      />
    </>
  )
}
