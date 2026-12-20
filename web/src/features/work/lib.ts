import type { Source } from './api'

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
