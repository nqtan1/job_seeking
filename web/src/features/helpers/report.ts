import type { Run, Step } from './api'

// Helpers for a research report (tool `research_report`, ADR 0052). All of it is untrusted text.

export type Source = { n: number; title: string; url: string | null }

/** The tool's `sources` output, one "n. title: url" per line. Only http(s) addresses become links. */
export const sourcesOf = (text: unknown): Source[] =>
  String(text ?? '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line, i) => {
      const m = /^(?:(\d+)\.\s+)?(.*): (https?:\/\/\S+)$/i.exec(line.trim())
      return m
        ? { n: Number(m[1] ?? i + 1), title: m[2], url: m[3] }
        : { n: i + 1, title: line.trim(), url: null }
    })

/** `[1]`, `[1, 2]`, `[1-3]` → links to the sources list; a number with no source stays text. */
export const linkCitations = (text: string, count: number) =>
  text.replace(/\[(\d+(?:\s*[,–-]\s*\d+)*)\](?![(:])/g, (_, inner: string) => {
    const linked = inner.replace(/\d+/g, (n) =>
      Number(n) >= 1 && Number(n) <= count ? `[${n}](#source-${n})` : n,
    )
    return `\\[${linked}\\]`
  })

/** The research step of a run: the one that feeds `into` (a review step), else any. */
export function researchStep(run: Run, into?: string): Step | undefined {
  const feeds = into ? run.handoffs.filter((h) => h.to_node === into).map((h) => h.from_node) : null
  return run.steps.find(
    (s) => typeof s.output?.sources === 'string' && (!feeds || feeds.includes(s.node_id)),
  )
}

/** The step a run is stopped on until the person decides. */
export const waitingReview = (run: Run): Step | undefined =>
  run.status === 'waiting'
    ? run.steps.find((s) => s.status === 'waiting' && s.output?.kind === 'review')
    : undefined
