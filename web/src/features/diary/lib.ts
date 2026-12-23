import type { components } from '@/lib/api/schema'

type Schema = components['schemas']
export type Page = Schema['DiaryPageOut']
export type PageItem = Schema['DiaryPageItem']
export type Preview = Schema['DiaryPreview']
export type Fact = Schema['recruitai__modules__diary__schemas__Fact']
export type Line = Schema['StoryLine']
export type Period = PageItem['period']
export type Settings = Schema['DiarySettings']
export const PERIODS: Period[] = ['day', 'week', 'month']
export const SUMMARY_MAX = 4000 // diary/schemas.py
export const OWN_WORDS_MAX = 10_000

export const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Today as `YYYY-MM-DD`, in the person's own time zone. */
export const today = () => new Intl.DateTimeFormat('en-CA').format(new Date())

/** A plain date (`starts_on`) is read and written in UTC, so no zone can shift its day. */
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)

export const dayAfter = (day: string) =>
  new Date(asDate(day).getTime() + 864e5).toISOString().slice(0, 10)

/** What a page covers, in words: one day, a span of days, or a month. */
export function title(
  p: { period: Period; starts_on: string; ends_on: string },
  locale: string,
): string {
  if (p.period === 'month') return monthOf(p.starts_on, locale)
  const format = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return p.period === 'day'
    ? format.format(asDate(p.starts_on))
    : format.formatRange(asDate(p.starts_on), asDate(p.ends_on))
}

export const monthOf = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    asDate(day),
  )

/** Items in their order, grouped under what `of` says of each. */
export function groupBy<T>(items: T[], of: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = of(item)
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return [...groups]
}

/** Only a path of this app may be a link. */
export const appLink = (link: string | null | undefined) =>
  link && link.startsWith('/') && !link.startsWith('//') ? link : null
