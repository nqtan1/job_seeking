import type { HTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router'
import { MenuButton } from '@/components/ContextMenu'
import type { ContextMenuApi } from '@/components/contextMenu'
import { useI18n, useT } from '@/i18n'
import { relTime } from '@/lib/time'
import { cn } from 'cn'
import { toolText } from '@/lib/tools'
import { TakeButton } from './Checklist'
import { dragLine } from './todos'
import { daysLeft, pathOf, type TodayItem } from './lib'
import { useTodayText } from './messages'

const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** One block of the board: its title stays, what is long scrolls inside it. Blocks share the height
 *  of the column (the longest gives way first); an empty one is a single quiet line. */
export function Block({
  id,
  title,
  count,
  note,
  alert,
  more,
  footer,
  className,
  drop,
  children,
}: {
  id: string
  title: string
  /** How many lines it holds, 0 = empty; left out for a text, which has no count. */
  count?: number
  /** What an empty block says, beside its title. */
  note: ReactNode
  alert?: boolean
  /** Small buttons at the end of the title's line. */
  more?: ReactNode
  footer?: ReactNode
  className?: string
  /** What a block that takes dropped lines listens to. */
  drop?: HTMLAttributes<HTMLElement>
  children: ReactNode
}) {
  return (
    <section
      {...drop}
      aria-labelledby={`${id}-h`}
      id={id}
      className={cn(
        'flex min-w-0 flex-col rounded-(--control-radius) border border-rule bg-sheet/40 px-3 py-2.5 lg:px-4',
        count === 0 ? 'shrink-0' : count === 1 ? 'pane:min-h-24' : 'pane:min-h-32',
        className,
      )}
    >
      <div
        className={cn('flex shrink-0 gap-x-3', more ? 'items-center' : 'flex-wrap items-baseline')}
      >
        <h2
          id={`${id}-h`}
          className={cn(
            't-caps min-w-0 break-words',
            alert && count !== 0 ? 'text-vermilion' : 'text-ink',
          )}
        >
          {title}
          {!!count && <span className="text-soft"> · {count}</span>}
        </h2>
        {count === 0 && <p className="t-note">{note}</p>}
        {more && <span className="ml-auto flex shrink-0">{more}</span>}
      </div>
      {count !== 0 && (
        // `relative`: a screen-reader label inside must not stretch the page
        <div className="relative -mx-1 min-h-0 grow overflow-y-auto px-1 py-1 flow:max-h-80">
          {children}
        </div>
      )}
      {footer && <div className="t-note mt-auto shrink-0 pt-1 empty:hidden">{footer}</div>}
    </section>
  )
}

/** A block of lines that each open their thing. */
export function Section({
  empty,
  items,
  now,
  action,
  menu,
  take,
  ...block
}: {
  id: string
  title: string
  empty: string
  items: TodayItem[]
  now: number
  alert?: boolean
  footer?: ReactNode
  className?: string
  /** The one next step shown under an empty state. */
  action?: { to: string; label: string }
  /** The right-click menu of the lines (the caller renders it). */
  menu?: ContextMenuApi<TodayItem>
  /** Lines can go in the checklist: what each is called there. */
  take?: (item: TodayItem) => string
}) {
  return (
    <Block
      {...block}
      count={items.length}
      note={
        <>
          {empty}
          {action && (
            <>
              {' '}
              <Link to={action.to} className={cn('text-vermilion underline', FOCUS)}>
                {action.label}
              </Link>
            </>
          )}
        </>
      }
    >
      <ul>
        {items.map((i) => {
          const source = `${i.kind}:${Object.values(i.link.ids).join(':')}`
          const line = take && { title: take(i), link: pathOf(i.link), source }
          return (
            <li
              key={`${source}:${i.at}:${i.title}`}
              {...menu?.rowProps(i)}
              {...(line && dragLine(line))}
              className="group flex items-center border-b border-rule last:border-b-0"
            >
              <Line item={i} now={now} />
              {line && <TakeButton line={line} />}
              {menu && <MenuButton menu={menu} target={i} />}
            </li>
          )
        })}
      </ul>
    </Block>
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
