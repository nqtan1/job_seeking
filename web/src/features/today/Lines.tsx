import { Link } from 'react-router'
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
  block,
  alert,
  action,
  footer,
}: {
  id: string
  title: string
  empty: string
  items: TodayItem[]
  now: number
  block?: string
  alert?: boolean
  /** The one next step shown under an empty state. */
  action?: { to: string; label: string }
  /** A link kept under the lines too (the empty state shows `action` instead). */
  footer?: { to: string; label: string }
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
            <li key={`${i.kind}:${Object.values(i.link.ids).join(':')}:${i.at}:${i.title}`}>
              <Line item={i} now={now} on={!!block && i.link.ids.block_id === block} />
            </li>
          ))}
        </ul>
      )}
      {footer && items.length > 0 && (
        <p className="mt-2">
          <Link to={footer.to} className={cn('t-ui text-vermilion underline', FOCUS)}>
            {footer.label}
          </Link>
        </p>
      )}
    </section>
  )
}

/** A line opens exactly its thing (`pathOf`); the chosen calendar block is marked and in view. */
function Line({ item, now, on }: { item: TodayItem; now: number; on: boolean }) {
  const { locale } = useI18n()
  const hour = (iso: string) =>
    new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  const calendar = item.kind === 'calendar_block'
  return (
    <Link
      to={pathOf(item.link)}
      aria-current={on || undefined}
      ref={on ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
      className={cn(
        'flex min-h-11 items-start gap-3 border-b border-rule py-2 transition-colors duration-(--motion-quick) hover:bg-sheet',
        on && 'bg-mark',
        FOCUS,
      )}
    >
      {calendar && (
        <span className="t-ui w-12 shrink-0 pt-0.5 text-soft tabular-nums">{hour(item.at)}</span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] leading-snug text-ink">{item.title}</span>
        <span className="t-ui block text-soft">
          {calendar && item.ends_at ? (
            `${hour(item.at)}–${hour(item.ends_at)}`
          ) : (
            <Sub item={item} now={now} />
          )}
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
