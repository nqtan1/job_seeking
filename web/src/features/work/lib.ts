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

/** A web source's address, only when it is http(s) (it came from a page the agent read). */
export const safeLink = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : undefined)

export const READER_HEIGHT = 560
