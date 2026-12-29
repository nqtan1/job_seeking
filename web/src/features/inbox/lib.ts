import type { components } from '@/lib/api/schema'
import type { TodayItem } from './api'

type Message = components['schemas']['MessageOut']

export const FILTERS = ['all', 'review', 'result', 'reminder'] as const
export type Filter = (typeof FILTERS)[number]
export type Kind = 'review' | 'result' | 'problem' | 'reminder'

/** One inbox row: a review waiting for the person (a flow run or an agent session), or a line the
 *  app posted to the Assistant conversation (a run's result or failure, a reminder). */
export type Item = { id: string; kind: Kind; title: string; at: string } & (
  | { source: 'flow'; runId: string }
  | { source: 'session'; sessionId: string }
  | { source: 'line'; link: string | null; report: boolean }
)

const LINE_KIND = {
  run_done: 'result',
  run_failed: 'problem',
  reminder: 'reminder',
  diary_ready: 'result',
  report: 'result',
  connection_lost: 'problem',
} as const

/** Reviews first (they need the person, soonest expiry first as `/today` sends them), then the
 *  newest lines. A posted "waiting for your review" line is left out: the live review stands for it,
 *  and is gone once decided. A reminder opens on what is still to do now, so only the newest one
 *  stays, and it goes once nothing is (`todo` false). Pure. */
export function inboxItems(needs: TodayItem[], messages: Message[], todo = true): Item[] {
  const reviews: Item[] = needs.flatMap((n): Item[] => {
    const { run_id, session_id } = n.link.ids
    const base = { kind: 'review' as const, title: n.title, at: n.at }
    if (n.kind === 'flow_review' && run_id)
      return [{ ...base, id: `flow-${run_id}`, source: 'flow', runId: run_id }]
    if (n.kind === 'session_review' && session_id)
      return [{ ...base, id: `session-${session_id}`, source: 'session', sessionId: session_id }]
    return []
  })
  const lines: Item[] = messages.flatMap((m) => {
    const inbox = m.meta?.inbox
    if (!inbox || inbox.kind === 'review_needed') return []
    const kind = LINE_KIND[inbox.kind]
    return [
      {
        id: m.id,
        kind,
        title: m.content,
        at: m.created_at,
        source: 'line',
        link: inbox.link ?? null,
        report: inbox.kind === 'report',
      },
    ]
  })
  const newest = (a: Item, b: Item) => b.at.localeCompare(a.at)
  lines.sort(newest)
  const reminder = todo ? lines.find((i) => i.kind === 'reminder') : undefined
  return [...reviews, ...lines.filter((i) => i.kind !== 'reminder' || i === reminder)]
}

/** Results show failures too: both are how a run ended. */
export const shows = (filter: Filter, item: Item) =>
  filter === 'all' || item.kind === filter || (filter === 'result' && item.kind === 'problem')

/** A row's kind colour: what needs you or failed is vermilion. */
export const KIND_COLOUR = {
  review: 'text-vermilion',
  problem: 'text-vermilion',
  result: 'text-group-job',
  reminder: 'text-group-personal',
}

export const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
