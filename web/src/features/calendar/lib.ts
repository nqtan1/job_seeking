import type { CSSProperties } from 'react'
import type { components } from '@/lib/api/schema'

export type CalendarItem = components['schemas']['CalendarItem']
export type View = 'day' | 'week' | 'month'
export const VIEWS: readonly View[] = ['day', 'week', 'month']

/** `--event`: the event's colour at Google, else a quiet line (the calendar's own colour). */
export const eventColor = (color: CalendarItem['color']) =>
  ({ '--event': color ? `var(--cal-${color})` : 'var(--rule)' }) as CSSProperties

const DAY_MS = 864e5

export const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

const two = (n: number) => String(n).padStart(2, '0')
/** `2026-12-21`: the day in the person's own time zone, as the address carries it. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`

/** The day an address names (`?date=`), or today when it is missing or not a real date. */
export function parseDay(s: string, today = new Date()): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
  return d && dayKey(d) === s ? d : new Date(today.getFullYear(), today.getMonth(), today.getDate())
}

const monday = (d: Date) => addDays(d, -((d.getDay() + 6) % 7))

/** What a view asks the server for: a day, a Monday-first week, or a month shown as six full
 *  weeks (42 days, within the server's 45). `end` is exclusive. */
export function rangeOf(view: View, anchor: Date): { start: Date; end: Date } {
  if (view === 'day') return { start: anchor, end: addDays(anchor, 1) }
  if (view === 'week') {
    const start = monday(anchor)
    return { start, end: addDays(start, 7) }
  }
  const start = monday(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  return { start, end: addDays(start, 42) }
}

/** The day before or after, a week before or after, or the month before or after. */
export function shift(view: View, anchor: Date, dir: 1 | -1): Date {
  if (view === 'day') return addDays(anchor, dir)
  if (view === 'week') return addDays(anchor, 7 * dir)
  return new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1)
}

export function daysOf({ start, end }: { start: Date; end: Date }): Date[] {
  const n = Math.round((end.getTime() - start.getTime()) / DAY_MS)
  return Array.from({ length: n }, (_, i) => addDays(start, i))
}

/** The items that touch a day (an event over midnight shows on both days). */
export function itemsOn(items: CalendarItem[], day: Date): CalendarItem[] {
  const from = day.getTime()
  const to = addDays(day, 1).getTime()
  return items.filter(
    (i) => new Date(i.starts_at).getTime() < to && new Date(i.ends_at).getTime() > from,
  )
}
