import { CircleCheck, CircleDashed, CircleDot, CircleMinus } from 'lucide-react'
import type { TodoItem } from '@/lib/useRunEvents'
import { cn } from 'cn'
import { useWorkText } from './messages'

const LOOK = {
  todo: { Icon: CircleDashed, tone: 'text-soft' },
  doing: { Icon: CircleDot, tone: 'text-vermilion' },
  done: { Icon: CircleCheck, tone: 'text-group-job' },
  skipped: { Icon: CircleMinus, tone: 'text-soft' },
} as const

/** The session's to-do list: each part of the request, where it stands, and what was found (or why
 *  it was skipped). Folded to its count once the session is over. */
export function TodoList({ items, folded = false }: { items: TodoItem[]; folded?: boolean }) {
  const t = useWorkText()
  if (!items.length) return null
  const done = items.filter((i) => i.state === 'done').length
  return (
    <details open={!folded} className="t-ui">
      <summary className="cursor-pointer text-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-vermilion">
        {t('work.todo', { done, all: items.length })}
      </summary>
      <ol aria-label={t('work.todo_label')} className="mt-2 space-y-2">
        {items.map((i) => {
          const { Icon, tone } = LOOK[i.state]
          return (
            <li key={i.n} className="flex gap-3">
              <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone)} />
              <div className="min-w-0 break-words">
                <span className={i.state === 'skipped' ? 'text-soft line-through' : 'text-ink'}>
                  {i.text}
                </span>
                <span className="sr-only"> ({t(`work.todo.${i.state}`)})</span>
                {i.note && <p className="text-soft">{i.note}</p>}
              </div>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
