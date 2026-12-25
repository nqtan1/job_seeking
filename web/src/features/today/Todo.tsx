import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useApplications } from '@/features/tracker/api'
import { needsAttention } from '@/features/tracker/attention'
import type { Attention } from '@/features/tracker/attention'
import { AttentionList } from '@/features/tracker/Insights'
import { TakeButton } from './Checklist'
import { dragLine } from './todos'
import { Block } from './Lines'
import { useTodayText } from './messages'

/** What the job search asks for: interviews coming, follow-ups due, offers saved but not applied
 *  to. Hidden while the person tracks no application. */
export function Todo({
  title,
  takes,
}: {
  title?: string | null
  /** The person's list is on the page: these lines can go in it. */
  takes: boolean
}) {
  const t = useTodayText()
  const apps = useApplications()
  const line = ({ app, kind }: Attention) => ({
    title: t(kind === 'interview' ? 'd.list_prepare' : 'd.list_follow', {
      company: app.company_name,
    }),
    link: kind === 'interview' ? `/tracker/${app.id}/prep` : '/tracker',
    source: `${kind === 'interview' ? kind : 'followup'}:${app.id}`,
  })
  if (apps.error) return <ErrorMessage error={apps.error} />
  if (!apps.data?.length) return null
  const items = needsAttention(apps.data)
  const saved = apps.data.filter((a) => a.status === 'to_apply').length
  return (
    <Block
      id="todo"
      title={title || t('d.todo')}
      count={items.length}
      note={t('d.todo_none')}
      footer={
        <>
          {saved > 0 && `${t('d.todo_saved', { n: String(saved) })} · `}
          <Link
            to="/tracker"
            className="text-vermilion underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
          >
            {t('d.todo_go')}
          </Link>
        </>
      }
    >
      <AttentionList
        items={items}
        compact
        rowProps={takes ? (a) => dragLine(line(a)) : undefined}
        extra={takes ? (a) => <TakeButton line={line(a)} /> : undefined}
      />
    </Block>
  )
}
