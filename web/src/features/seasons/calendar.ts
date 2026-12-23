import { useSyncExternalStore } from 'react'
import type { Lang } from '@/i18n'

/** When each decoration is up. Seasons are always there; a festival takes their place on its days. */
const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const
const FESTIVALS = ['newyear', 'tet', 'easter', 'midautumn', 'christmas'] as const
export type Scene = (typeof SEASONS)[number] | (typeof FESTIVALS)[number]
type Region = 'asia' | 'europe'

// First day of Tết and the Mid-Autumn full moon, as MMDD, on Hanoi time. Not the browser's Chinese
// calendar: it says 7 February for 2027 (official: the 6th), and Vietnam and China differ in 2030 and 2034.
// ponytail: a table to 2036, then only the seasons and the solar festivals stay; add rows before.
const LUNAR: Record<number, [tet: number, moon: number]> = {
  2027: [206, 915],
  2028: [126, 1003],
  2029: [213, 922],
  2030: [202, 912],
  2031: [123, 1001],
  2032: [211, 919],
  2033: [131, 908],
  2034: [219, 926],
  2035: [208, 916],
  2036: [128, 1004],
}

/** A calendar day as a number (no hours, so no daylight-saving surprises). */
const day = (y: number, mmdd: number) => Date.UTC(y, Math.floor(mmdd / 100) - 1, mmdd % 100) / 864e5
const dayOf = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5
const dateOf = (n: number) => {
  const d = new Date(n * 864e5)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

/** Easter Sunday, Gregorian (Meeus/Jones/Butcher). */
function easter(y: number) {
  const a = y % 19
  const b = Math.floor(y / 100)
  const c = y % 100
  const g = Math.floor((8 * b + 13) / 25)
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return day(y, Math.floor(n / 31) * 100 + (n % 31) + 1)
}

/** The scene of a day for the regions whose festivals the person keeps.
 *  ponytail: northern seasons, by whole months; flip them by time zone if we open in the south. */
export function sceneOn(date: Date, regions: readonly Region[]): Scene {
  const n = dayOf(date)
  const y = date.getFullYear()
  const mmdd = (date.getMonth() + 1) * 100 + date.getDate()
  const near = (at: number, before: number, after: number) => n >= at - before && n <= at + after
  if (mmdd >= 1231 || mmdd <= 102) return 'newyear'
  const lunar = LUNAR[y]
  if (lunar && regions.includes('asia')) {
    if (near(day(y, lunar[0]), 7, 6)) return 'tet' // from the Kitchen Gods' day to the 7th
    if (near(day(y, lunar[1]), 7, 1)) return 'midautumn'
  }
  if (regions.includes('europe')) {
    if (mmdd >= 1201 && mmdd <= 1226) return 'christmas'
    if (near(easter(y), 7, 1)) return 'easter' // Palm Sunday to Easter Monday
  }
  return SEASONS[Math.floor(((date.getMonth() + 1) % 12) / 3)]
}

/** What is up from `date` for a year: the day-by-day scenes, grouped. */
export function yearFrom(date: Date, regions: readonly Region[]) {
  const spans: { scene: Scene; from: Date; to: Date }[] = []
  for (let i = 0; i < 366; i++) {
    const d = dateOf(dayOf(date) + i)
    const scene = sceneOn(d, regions)
    const last = spans.at(-1)
    if (last?.scene === scene) last.to = d
    else spans.push({ scene, from: d, to: d })
  }
  return spans
}

export const CHOICES = ['auto', 'asia', 'europe', 'both', 'off'] as const
export type SeasonChoice = (typeof CHOICES)[number]

/** `auto`: Vietnamese or an Asian time zone brings the Asian festivals; French or any other time
 *  zone the European ones. Vietnamese in Paris gets both. */
export function regionsOf(
  choice: SeasonChoice,
  lang: Lang,
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Region[] {
  if (choice === 'off') return []
  if (choice === 'both') return ['asia', 'europe']
  if (choice !== 'auto') return [choice]
  const east = /^Asia\//.test(zone)
  const out: Region[] = []
  if (east || lang === 'vi') out.push('asia')
  if (!east || lang === 'fr') out.push('europe')
  return out
}

/** A choice kept on this device, like the theme. */
function kept<T extends string>(key: string, all: readonly T[], first: T) {
  const listeners = new Set<() => void>()
  let current = first
  try {
    current = all.find((v) => v === localStorage.getItem(key)) ?? first
  } catch {
    /* storage can be blocked; the choice then lasts for the session only */
  }
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => void listeners.delete(l)
  }
  const set = (v: T) => {
    current = v
    try {
      localStorage.setItem(key, v)
    } catch {
      /* see above */
    }
    listeners.forEach((l) => l())
  }
  return () => [useSyncExternalStore(subscribe, () => current), set] as const
}

export const useSeasons = kept('seasons', CHOICES, 'auto')
export const MOTIONS = ['live', 'still'] as const
/** `still`: the scenes stay, nothing falls. The way to stop the motion (WCAG 2.2.2). */
export const useMotion = kept('seasons.motion', MOTIONS, 'live')
