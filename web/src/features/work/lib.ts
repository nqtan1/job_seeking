import type { Source } from './api'

/** One line of an answer and what it cites: `n` counts the session's sources (oldest first);
 *  `source` null = a mark with no kept quote behind it (shown as not checked). */
export type Line = { text: string; cites: { n: number; source: Source | null }[] }

const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

/** The answer line by line, each with its sources: its `[n]` marks, and every kept quote it
 *  repeats word for word (case and spacing aside). */
export function citedLines(text: string, sources: Source[]): Line[] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((line) => {
      const cites = new Map<number, Source | null>()
      for (const m of line.matchAll(/\[(\d+)\]/g)) cites.set(+m[1], sources[+m[1] - 1] ?? null)
      const flat = fold(line)
      sources.forEach((s, i) => {
        if (fold(s.quote) && flat.includes(fold(s.quote))) cites.set(i + 1, s)
      })
      return {
        text: line.replace(/\s*\[\d+\]/g, ''),
        cites: [...cites].sort(([a], [b]) => a - b).map(([n, source]) => ({ n, source })),
      }
    })
}

/** Where a source is: its title, else the page's host, else the address. */
export function sourceName(s: Source): string {
  if (s.title) return s.title
  try {
    return new URL(s.url ?? '').host
  } catch {
    return s.url ?? ''
  }
}

export const READER_HEIGHT = 560
