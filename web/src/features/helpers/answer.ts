import type { Graph } from './graph'

// What a finished run's result says, read as a document: labels, fields, and the text to copy or keep.

const HIDDEN = new Set(['branch', 'decision', 'note', 'search_suggestions_html'])
const SHORT_CHARS = 80

/** `job_title` → "Job title": a field name read as a label. */
export const fieldLabel = (k: string) =>
  (k.charAt(0).toUpperCase() + k.slice(1)).replaceAll('_', ' ')

/** The labels the person wrote on the flow's Start or Result fields, else the names made readable. */
export function labelsOf(graph: Graph | undefined, type: 'input' | 'output') {
  const labels = new Map<string, string>()
  for (const n of graph?.nodes ?? [])
    if (n.type === type && 'fields' in n)
      for (const f of n.fields) if (f.label) labels.set(f.name, f.label)
  return (k: string) => labels.get(k) ?? fieldLabel(k)
}

const isEmpty = (v: unknown) =>
  v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.length === 0)

/** The written fields of a result, empty ones and bookkeeping left out. */
export const answerFields = (result: Record<string, unknown>): [string, unknown][] =>
  Object.entries(result).filter(([k, v]) => !k.startsWith('_') && !HIDDEN.has(k) && !isEmpty(v))

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

/** A value that fits on one line (an address does not: it is shown whole): it goes in the row of key facts, not in a section of its own. */
export const isShort = (v: unknown) =>
  typeof v === 'number' ||
  typeof v === 'boolean' ||
  (typeof v === 'string' && v.length <= SHORT_CHARS && !/\n|https?:/.test(v.trim()))

export type YesNo = { yes: string; no: string }

/** Any value in words on one line, never JSON. */
export function inWords(v: unknown, say: YesNo): string {
  if (typeof v === 'boolean') return v ? say.yes : say.no
  if (Array.isArray(v)) return v.map((x) => inWords(x, say)).join(', ')
  if (isRecord(v))
    return Object.entries(v)
      .filter(([, x]) => !isEmpty(x))
      .map(([k, x]) => `${fieldLabel(k)}: ${inWords(x, say)}`)
      .join('; ')
  return v == null ? '' : String(v)
}

/** The whole answer as Markdown, for Copy and Keep: one text as it is, several under their labels. */
export function answerText(
  fields: [string, unknown][],
  labelOf: (k: string) => string,
  say: YesNo,
): string {
  const text = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => `- ${inWords(x, say)}`).join('\n') : inWords(v, say)
  if (fields.length === 1) return text(fields[0][1])
  return fields.map(([k, v]) => `## ${labelOf(k)}\n\n${text(v)}`).join('\n\n')
}
