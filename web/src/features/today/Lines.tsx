import { Link } from 'react-router'
import { MenuButton } from '@/components/ContextMenu'
import type { ContextMenuApi } from '@/components/contextMenu'
import { useI18n, useT } from '@/i18n'
import { relTime } from '@/lib/time'
import { cn } from 'cn'
import { toolText } from '@/lib/tools'
import { daysLeft, pathOf, type TodayItem } from './lib'
import { useTodayText } from './messages'

const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** One section of the board: a small-caps heading, then its lines or a quiet "nothing here". */
export function Section({
  id,
  title,
  empty,
  items,
  now,
  alert,
  action,
  menu,
}: {
  id: string
  title: string
  empty: string
  items: TodayItem[]
  now: number
  alert?: boolean
  /** The one next step shown under an empty state. */
  action?: { to: string; label: string }
  /** The right-click menu of the lines (the caller renders it). */
  menu?: ContextMenuApi<TodayItem>
}) {
  return (
    <section
      aria-labelledby={`${id}-h`}
      id={id}
      className="min-w-0 rounded-(--control-radius) border border-rule bg-sheet/40 p-3 lg:p-4"
    >
      <h2 id={`${id}-h`} className={cn('t-caps mb-1', alert ? 'text-vermilion' : 'text-ink')}>
        {title}
        {items.length > 0 && <span className="text-soft"> · {items.length}</span>}
      </h2>
      {items.length === 0 ? (
        <p className="t-note">
          {empty}
          {action && (
            <>
              {' '}
              <Link to={action.to} className={cn('text-vermilion underline', FOCUS)}>
                {action.label}
              </Link>
            </>
          )}
        </p>
      ) : (
        <ul>
          {items.map((i) => (
            <li
              key={`${i.kind}:${Object.values(i.link.ids).join(':')}:${i.at}:${i.title}`}
              {...menu?.rowProps(i)}
              className="group flex items-center border-b border-rule"
            >
              <Line item={i} now={now} />
              {menu && <MenuButton menu={menu} target={i} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** A line opens exactly its thing (`pathOf`). */
function Line({ item, now }: { item: TodayItem; now: number }) {
  return (
    <Link
      to={pathOf(item.link)}
      className={cn(
        'flex min-h-11 min-w-0 flex-1 items-start gap-3 py-2 transition-colors duration-(--motion-quick) hover:bg-sheet',
        FOCUS,
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] leading-snug text-ink">{item.title}</span>
        <span className="t-ui block text-soft">
          <Sub item={item} now={now} />
        </span>
      </span>
    </Link>
  )
}

/** The second line: what kind of thing it is and when (a flow review also says when it expires). */
function Sub({ item, now }: { item: TodayItem; now: number }) {
  const t = useTodayText()
  const tt = useT()
  const { locale } = useI18n()
  const ago = relTime(item.at, locale, now)
  const days = (n: number) =>
    new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(n, 'day')
  switch (item.kind) {
    case 'session_review':
      return `${item.detail ? t('d.review_step', { step: toolText(tt, item.detail, 'name') }) : t('d.review')} · ${ago}`
    case 'flow_review':
      return item.expires_at
        ? `${t('d.review_run')} · ${t('d.expires', { when: days(daysLeft(item.expires_at, now)) })}`
        : t('d.review_run')
    case 'work_running':
      return `${t('d.work')} · ${ago}`
    case 'flow_running':
      return `${t('d.flow')} · ${ago}`
    default:
      return [item.detail, ago].filter(Boolean).join(' · ')
  }
}
