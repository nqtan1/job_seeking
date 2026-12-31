import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { cn } from 'cn'
import { useCalendar } from './api'
import {
  addDays,
  dayKey,
  daysOf,
  eventColor,
  itemsOn,
  parseDay,
  rangeOf,
  shift,
  VIEWS,
  type CalendarItem,
} from './lib'
import { useCalendarText } from './messages'
import { useAgendaView } from './useAgendaView'

const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
const MONTH_CELL_ITEMS = 3 // lines a month cell shows before "+N more"

const HANDS_OFF_MS = 2 * 60_000 // after the person scrolls, the agenda stops following the time this long

/** Brings the red line (in a month: today) a third down its block, if it is there (moves the block only: scrollIntoView
 *  would move the page). */
function showNow(box: HTMLElement | null) {
  const line = box?.querySelector('[data-now]')
  if (!box || !line) return false
  box.scrollTop +=
    line.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3
  return true
}

/** A long day opens at the red line and follows it, unless the person is looking elsewhere.
 *  `shown` = what the block shows: a change starts over. */
function useFollowNow(shown: string) {
  const body = useRef<HTMLDivElement>(null)
  const touched = useRef(0)
  const now = useNow()
  useEffect(() => {
    touched.current = 0
    if (!showNow(body.current) && body.current) body.current.scrollTop = 0
  }, [shown])
  useEffect(() => {
    const follow = () => {
      if (Date.now() - touched.current > HANDS_OFF_MS) showNow(body.current)
    }
    follow()
    // a taller window clamps the scroll; a smaller one must find the line again
    const size = new ResizeObserver(follow)
    if (body.current) size.observe(body.current)
    return () => size.disconnect()
  }, [now])
  const onTouch = () => {
    touched.current = Date.now()
  }
  const touch = {
    onWheel: onTouch,
    onPointerDown: onTouch,
    onTouchMove: onTouch,
    onKeyDown: onTouch,
  }
  return { body, touch }
}

/** The agenda on Today: the person's Google events and planned blocks by day, week or month, changed
 *  in place. The view and the day live in the address (`/?view=week&date=2026-12-21`). */
export function Agenda({
  next,
  title,
  className,
}: {
  /** What comes next (from the Today brief): said when today is empty. */
  next: { title: string; at: string }[]
  title?: string | null
  className?: string
}) {
  const t = useCalendarText()
  const { view, anchor, set } = useAgendaView()
  const range = rangeOf(view, anchor)
  // The month's six weeks hold its days and weeks too: a view change reads nothing new.
  const month = rangeOf('month', anchor)
  const q = useCalendar(month.start, month.end)
  const items = q.data?.items ?? []
  const google = q.data?.google
  // Google's events are missing: an empty day is not a free one
  const unknown = google === 'expired' || google === 'down'
  const { body, touch } = useFollowNow(`${view} ${dayKey(anchor)} ${q.isPending}`)
  const tomorrow = addDays(parseDay(''), 1).getTime()
  const later =
    q.data &&
    view === 'day' &&
    addDays(anchor, 1).getTime() === tomorrow &&
    itemsOn(items, anchor).length === 0
      ? next.find((n) => new Date(n.at).getTime() >= tomorrow)
      : undefined

  return (
    <section
      id="calendar"
      aria-labelledby="calendar-h"
      aria-busy={q.isPlaceholderData || undefined}
      className={cn(
        'flex min-h-0 min-w-0 flex-col gap-3 rounded-(--control-radius) border border-rule bg-sheet/40 p-3 lg:p-4',
        className,
      )}
    >
      <h2 id="calendar-h" className="t-caps text-ink">
        {title || t('c.title')}
      </h2>
      <Controls />
      {google === 'off' && (
        <p className="t-note">
          {t('c.connect')}{' '}
          <Link to="/tools" className={cn('text-vermilion underline', FOCUS)}>
            {t('c.connect_go')}
          </Link>
        </p>
      )}
      {google === 'expired' && (
        <p role="alert" className="t-note text-ink">
          {t('c.expired')}{' '}
          <Link to="/tools?connect=google" className={cn('text-vermilion underline', FOCUS)}>
            {t('c.expired_go')}
          </Link>
        </p>
      )}
      {google === 'down' && (
        <p role="status" className="t-note text-ink">
          {t('c.down')}
        </p>
      )}
      <ErrorMessage error={q.error} />
      {/* another month on its way: the old one dims, it does not flash empty */}
      <div
        ref={body}
        role="group"
        aria-labelledby="calendar-h"
        tabIndex={0}
        {...touch}
        className={cn(
          'relative -mx-1 min-h-0 overflow-y-auto px-1 transition-opacity duration-(--motion-base)',
          FOCUS,
          view === 'day' ? 'flow:max-h-96' : 'flow:max-h-[70dvh]',
          q.isPlaceholderData && 'opacity-40',
        )}
      >
        {q.isPending ? (
          <ListSkeleton />
        ) : !q.data ? null : view === 'month' ? (
          <Month
            items={items}
            anchor={anchor}
            start={range.start}
            open={(d) => set({ view: '', date: dayKey(d) })}
          />
        ) : view === 'week' ? (
          <Week items={items} days={daysOf(range)} />
        ) : (
          <Lines items={itemsOn(items, anchor)} day={anchor} unknown={unknown} />
        )}
      </div>
      {later && <UpNext item={later} />}
    </section>
  )
}

/** View and day buttons, then the dates shown. The view buttons come first, so they stay under the
 *  pointer when the block grows. */
function Controls() {
  const t = useCalendarText()
  const { locale } = useI18n()
  const { view, anchor, set } = useAgendaView()
  const go = (d: Date) => set({ date: dayKey(d) })
  const [today] = useState(() => dayKey(new Date())) // once per visit: render stays pure
  const fmt = new Intl.DateTimeFormat(
    locale,
    view === 'month'
      ? { month: 'long', year: 'numeric' }
      : view === 'day'
        ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
        : { day: 'numeric', month: 'long', year: 'numeric' },
  )
  const { start } = rangeOf(view, anchor)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div role="group" aria-label={t('c.view')} className="flex gap-1">
        {VIEWS.map((v) => (
          <Button
            key={v}
            size="sm"
            variant={v === view ? 'default' : 'outline'}
            aria-pressed={v === view}
            onClick={() => set({ view: v === 'day' ? '' : v })}
          >
            {t(`c.${v}`)}
          </Button>
        ))}
      </div>
      <div className="flex gap-1">
        <Button
          size="sm"
          variant="outline"
          aria-label={t('c.prev')}
          onClick={() => go(shift(view, anchor, -1))}
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <Button size="sm" variant="outline" onClick={() => set({ date: '' })}>
          {t('c.today')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label={t('c.next')}
          onClick={() => go(shift(view, anchor, 1))}
        >
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
      {/* today's date is already the title of the page */}
      <p
        className={cn(
          't-note text-ink first-letter:uppercase',
          view === 'day' && dayKey(anchor) === today && 'sr-only',
        )}
        aria-live="polite"
      >
        {view === 'week' ? fmt.formatRange(start, addDays(start, 6)) : fmt.format(anchor)}
      </p>
    </div>
  )
}

function UpNext({ item }: { item: { title: string; at: string } }) {
  const t = useCalendarText()
  const { locale } = useI18n()
  const when = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(item.at))
  return <p className="t-note">{t('c.up_next', { what: item.title, when })}</p>
}

function useTime() {
  const { locale } = useI18n()
  const f = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
  return (iso: string) => f.format(new Date(iso))
}

/** The clock, read again every half minute. */
function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [])
  return now
}

/** The red line of the current time. */
function NowLine({ now }: { now: Date }) {
  const t = useCalendarText()
  const time = useTime()
  return (
    <div
      data-now
      className="flex items-center gap-1.5 py-0.5 font-ui text-xs font-semibold text-destructive tabular-nums"
    >
      <span className="sr-only">{t('c.now')}</span>
      <time dateTime={now.toISOString()}>{time(now.toISOString())}</time>
      <span aria-hidden className="h-0.5 flex-1 rounded-full bg-destructive" />
    </div>
  )
}

/** A day's lines: the hours small above the title, so the title has the whole width of the column.
 *  Today, the red line stands inside the event going on, else between what is over and what is to
 *  come: never under an event that has not ended. */
function Lines({
  items,
  day,
  unknown = false,
}: {
  items: CalendarItem[]
  day: Date
  unknown?: boolean
}) {
  const t = useCalendarText()
  const time = useTime()
  const now = useNow()
  const isToday = dayKey(day) === dayKey(now)
  const line = isToday && <NowLine now={now} />
  if (items.length === 0)
    return (
      <>
        {line}
        {!unknown && <p className="t-note">{t('c.none')}</p>}
      </>
    )
  const upcoming = items.findIndex((i) => new Date(i.starts_at) > now)
  const at = upcoming < 0 ? items.length : upcoming
  // the last one to start, if it is still going on
  const during = at > 0 && new Date(items[at - 1]!.ends_at) > now ? at - 1 : -1
  return (
    <ul>
      {items.map((i, n) => (
        <Fragment key={`${i.source}:${i.id}:${i.starts_at}`}>
          {n === at && during < 0 && line && <li>{line}</li>}
          <li
            style={eventColor(i.color)}
            className={cn(
              'my-1 rounded-(--control-radius) border-l-4 border-l-(--event) py-1.5 pl-2',
              i.color && 'bg-(--event)/10',
            )}
          >
            <span className="block font-ui text-xs text-soft tabular-nums">
              {time(i.starts_at)}–{time(i.ends_at)}
            </span>
            {n === during && line}
            <span className="block break-words text-[15px] leading-snug text-ink">
              {i.title}
              {i.status === 'proposed' && (
                <span className="t-ui text-soft"> · {t('c.planned')}</span>
              )}
            </span>
          </li>
        </Fragment>
      ))}
      {at === items.length && during < 0 && line && <li>{line}</li>}
    </ul>
  )
}

/** Week view: seven columns from lg, one day under the other below that. */
function Week({ items, days }: { items: CalendarItem[]; days: Date[] }) {
  const { locale } = useI18n()
  const head = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' })
  const [today] = useState(() => dayKey(new Date())) // once per visit: render stays pure
  return (
    <div className="grid gap-2 lg:grid-cols-7">
      {days.map((d) => (
        <section
          key={dayKey(d)}
          aria-label={head.format(d)}
          className={cn(
            'min-w-0 rounded-(--control-radius) border border-rule bg-paper p-2',
            dayKey(d) === today && 'border-vermilion',
          )}
        >
          <h3 className="t-caps sticky top-0 -mx-1 -mt-1 bg-paper px-1 pt-1 pb-1 first-letter:uppercase">
            {head.format(d)}
          </h3>
          <Lines items={itemsOn(items, d)} day={d} />
        </section>
      ))}
    </div>
  )
}

/** Month view: six weeks in a grid; a day opens the Day view. A phone shows the same grid with
 *  only the count of lines, since titles do not fit. */
function Month({
  items,
  anchor,
  start,
  open,
}: {
  items: CalendarItem[]
  anchor: Date
  start: Date
  open: (d: Date) => void
}) {
  const t = useCalendarText()
  const time = useTime()
  const { locale } = useI18n()
  const days = daysOf({ start, end: addDays(start, 42) })
  const [today] = useState(() => dayKey(new Date())) // once per visit: render stays pure
  const name = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const full = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <div className="grid grid-cols-7 gap-px overflow-hidden rounded-(--control-radius) border border-rule bg-rule">
      {days.slice(0, 7).map((d) => (
        <div key={dayKey(d)} className="t-caps bg-sheet p-1 text-center first-letter:uppercase">
          {name.format(d)}
        </div>
      ))}
      {days.map((d) => {
        const own = itemsOn(items, d)
        return (
          <button
            key={dayKey(d)}
            type="button"
            data-now={dayKey(d) === today || undefined}
            aria-label={t('c.open_day', { day: full.format(d) })}
            onClick={() => open(d)}
            className={cn(
              'flex min-h-20 min-w-0 flex-col items-stretch gap-0.5 bg-paper p-1 text-left hover:bg-sheet',
              d.getMonth() !== anchor.getMonth() && 'text-soft',
              FOCUS,
            )}
          >
            <span
              className={cn(
                't-ui tabular-nums',
                dayKey(d) === today && 'font-semibold text-vermilion',
              )}
            >
              {d.getDate()}
            </span>
            {own.slice(0, MONTH_CELL_ITEMS).map((i) => (
              <span
                key={`${i.source}:${i.id}`}
                style={eventColor(i.color)}
                className="hidden truncate border-l-3 border-l-(--event) pl-1 text-xs text-ink sm:block"
              >
                {time(i.starts_at)} {i.title}
              </span>
            ))}
            {own.length > 0 && <span className="t-ui text-soft sm:hidden">{own.length}</span>}
            {own.length > MONTH_CELL_ITEMS && (
              <span className="t-ui hidden text-soft sm:block">
                {t('c.more', { n: String(own.length - MONTH_CELL_ITEMS) })}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
