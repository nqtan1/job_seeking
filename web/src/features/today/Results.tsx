import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { RowMenu } from '@/components/ContextMenu'
import { copyText, only, useContextMenu } from '@/components/contextMenu'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useT } from '@/i18n'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import { toast } from '@/lib/toast'
import { pathOf, type TodayItem } from './lib'
import { Section } from './Lines'
import { useTodayText } from './messages'

/** For good: the flow run behind a result, with its steps. */
function useDeleteRun() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/flow-runs/{run_id}', { params: { path: { run_id: id } } }),
      ),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: ['helper-run', id] })
      for (const key of ['today', 'results', 'helper-runs', 'helper-flows'])
        void qc.invalidateQueries({ queryKey: [key] })
    },
  })
}

/** The results of the week; right click (or the "..." button) offers Open, Copy title and Delete. */
export function Results({
  items,
  now,
  title,
  className,
}: {
  items: TodayItem[]
  now: number
  title?: string | null
  className?: string
}) {
  const t = useTodayText()
  const common = useT()
  const navigate = useNavigate()
  const menu = useContextMenu<TodayItem>()
  const del = useDeleteRun()
  const cur = menu.state?.target
  return (
    <>
      <Section
        id="results"
        title={title || t('d.results')}
        empty={t('d.results_none')}
        items={items}
        now={now}
        action={{ to: '/automate', label: t('d.results_go') }}
        menu={menu}
        className={className}
        footer={del.error && <ErrorMessage error={del.error} />}
      />
      <RowMenu
        menu={menu}
        onOpen={(i) => navigate(pathOf(i.link))}
        askDelete={t('d.delete_ask')}
        onDelete={(i) =>
          del.mutate(i.link.ids.result_id, { onSuccess: () => toast(t('d.deleted')) })
        }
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
