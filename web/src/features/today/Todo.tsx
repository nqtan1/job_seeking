import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useApplications } from '@/features/tracker/api'
import { needsAttention } from '@/features/tracker/attention'
import { AttentionList } from '@/features/tracker/Insights'
import { useTodayText } from './messages'

const SHOWN = 5

/** What the job search asks for: interviews coming, follow-ups due, offers saved but not applied
 *  to. Hidden while the person tracks no application. */
export function Todo() {
  const t = useTodayText()
  const apps = useApplications()
  if (apps.error) return <ErrorMessage error={apps.error} />
  if (!apps.data?.length) return null
  const items = needsAttention(apps.data)
  const saved = apps.data.filter((a) => a.status === 'to_apply').length
  return (
    <section
      aria-labelledby="todo-h"
      className="min-w-0 rounded-(--control-radius) border border-rule bg-sheet/40 p-3 lg:p-4"
    >
      <h2 id="todo-h" className="t-caps mb-1 text-ink">
        {t('d.todo')}
        {items.length > 0 && <span className="text-soft"> · {items.length}</span>}
      </h2>
      {items.length === 0 ? (
        <p className="t-note">{t('d.todo_none')}</p>
      ) : (
        <AttentionList items={items.slice(0, SHOWN)} />
      )}
      <p className="t-note mt-2">
        {saved > 0 && `${t('d.todo_saved', { n: String(saved) })} · `}
        <Link
          to="/tracker"
          className="text-vermilion underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          {t('d.todo_go')}
        </Link>
      </p>
    </section>
  )
}
