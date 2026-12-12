import type { useT } from '@/i18n'
import type { ResultItem } from './api'

const PREFERRED = ['message', 'text', 'summary', 'answer', 'result', 'content']

/** The first piece of prose in a parsed value: a preferred key first, then any string inside. */
function firstText(v: unknown): string {
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map(firstText).find(Boolean) ?? ''
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    const keys = [...PREFERRED.filter((k) => k in o), ...Object.keys(o)]
    return keys.map((k) => firstText(o[k])).find(Boolean) ?? ''
  }
  return ''
}

/** A result's preview as words, never raw JSON. A flow result arrives as the start of its JSON
 *  (clipped by the API), so a value that does not parse gives its first quoted value. */
export function readable(s: string): string {
  const t = s.trim()
  if (!t.startsWith('{') && !t.startsWith('[')) return s
  try {
    return firstText(JSON.parse(t))
  } catch {
    const m = /"[^"]*"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(t)
    return m ? m[1].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1') : ''
  }
}

const VERDICTS = new Set(['go', 'maybe', 'no_go'])

/** The line under a result's title, in words: a run's (or kept run's) text, a fit's verdict translated. */
export function subtitleOf(item: ResultItem, t: ReturnType<typeof useT>): string {
  const s = item.subtitle
  if (item.kind === 'flow_runs') return readable(s) // a note is the user's own text, kept as is
  if (item.kind !== 'fit') return s
  return s
    .split(' · ')
    .map((p) => (VERDICTS.has(p) ? t(`fit.${p}` as 'fit.go') : p))
    .join(' · ')
}
