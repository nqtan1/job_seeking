import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { useCalendar } from './api'
import {
  addDays,
  dayKey,
  daysOf,
  itemsOn,
  parseDay,
  rangeOf,
  shift,
  VIEWS,
  type CalendarItem,
  type View,
} from './lib'
import { useCalendarText } from './messages'

const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
const MONTH_CELL_ITEMS = 3 // lines a month cell shows before "+N more"

/** `/calendar`: the person's Google events and planned blocks by day, week or month. The view and
 *  the day live in the address (`?view=week&date=2026-12-21`), so a view can be shared or kept. */
export function CalendarPage() {
  const t = useCalendarText()
  const { locale } = useI18n()
  const [s, set] = useSearchState(['view', 'date'] as const)
  const view: View = VIEWS.find((v) => v === s.view) ?? 'day'
  const anchor = parseDay(s.date)
  const range = rangeOf(view, anchor)
  const q = useCalendar(range.start, range.end)
  const items = q.data?.items ?? []
  const go = (d: Date) => set({ date: dayKey(d) })
  const title = new Intl.DateTimeFormat(
    locale,
    view === 'month'
      ? { month: 'long', year: 'numeric' }
      : view === 'day'
        ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
        : { day: 'numeric', month: 'long', year: 'numeric' },
  ).format(view === 'week' ? range.start : anchor)

  return (
    <Page
      fill
      title={t('c.title')}
      actions={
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
      }
    >
      <div className="flex flex-wrap items-center gap-2">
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
        <h2 className="t-caps ml-1 first-letter:uppercase" aria-live="polite">
          {title}
        </h2>
      </div>
      {q.data && !q.data.connected && (
        <p className="t-note">
          {t('c.connect')}{' '}
          <Link to="/tools" className={cn('text-vermilion underline', FOCUS)}>
            {t('c.connect_go')}
          </Link>
        </p>
      )}
      <ErrorMessage error={q.error} />
      {q.isPending ? (
        <ListSkeleton />
      ) : view === 'month' ? (
        <Month
          items={items}
          anchor={anchor}
          start={range.start}
          open={(d) => set({ view: '', date: dayKey(d) })}
        />
      ) : (
        <Days items={items} days={daysOf(range)} />
      )}
    </Page>
  )
}

function useTime() {
  const { locale } = useI18n()
  const f = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
  return (iso: string) => f.format(new Date(iso))
}

/** One line: the hours, the title, and "planned" for a block that is still only a proposal here. */
function Line({ item }: { item: CalendarItem }) {
  const t = useCalendarText()
  const time = useTime()
  return (
    <li className="flex gap-3 border-b border-rule py-2">
      <span className="t-ui w-24 shrink-0 text-soft tabular-nums">
        {time(item.starts_at)}–{time(item.ends_at)}
      </span>
      <span className="min-w-0 flex-1 break-words text-[15px] leading-snug text-ink">
        {item.title}
        {item.status === 'proposed' && <span className="t-ui text-soft"> · {t('c.planned')}</span>}
      </span>
    </li>
  )
}

/** Day view (one day) and week view (seven days): each day a heading and its lines. */
function Days({ items, days }: { items: CalendarItem[]; days: Date[] }) {
  const t = useCalendarText()
  const { locale } = useI18n()
  const head = new Intl.DateTimeFormat(
    locale,
    days.length === 1 ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' },
  )
  const [today] = useState(() => dayKey(new Date())) // once per visit: render stays pure
  return (
    <div className={cn('grid gap-3', days.length > 1 && 'md:grid-cols-7')}>
      {days.map((d) => {
        const own = itemsOn(items, d)
        return (
          <section
            key={dayKey(d)}
            aria-label={head.format(d)}
            className={cn(
              'min-w-0 rounded-(--control-radius) border border-rule bg-sheet/40 p-3',
              dayKey(d) === today && 'border-vermilion',
            )}
          >
            <h3 className="t-caps mb-1 first-letter:uppercase">{head.format(d)}</h3>
            {own.length === 0 ? (
              <p className="t-note">{t('c.none')}</p>
            ) : (
              <ul>
                {own.map((i) => (
                  <Line key={`${i.source}:${i.id}:${i.starts_at}`} item={i} />
                ))}
              </ul>
            )}
          </section>
        )
      })}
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
                className="hidden truncate text-xs text-ink sm:block"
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
