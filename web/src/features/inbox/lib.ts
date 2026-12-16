import type { components } from '@/lib/api/schema'
import type { RunListItem, SessionReview } from './api'

type Message = components['schemas']['MessageOut']

export const FILTERS = ['all', 'review', 'result', 'reminder'] as const
export type Filter = (typeof FILTERS)[number]
export type Kind = 'review' | 'result' | 'problem' | 'reminder'

/** One inbox row: a review waiting for the person (a flow run or an agent session), or a line the
 *  app posted to the Assistant conversation (a run's result or failure, a reminder). */
export type Item = { id: string; kind: Kind; title: string; at: string } & (
  | { source: 'flow'; runId: string }
  | { source: 'session'; review: SessionReview }
  | { source: 'line'; link: string | null }
)

const LINE_KIND = { run_done: 'result', run_failed: 'problem', reminder: 'reminder' } as const

/** Reviews first (they need the person), then the newest lines. A posted "waiting for your review"
 *  line is left out: the live review stands for it, and is gone once decided. Pure. */
export function inboxItems(
  flows: RunListItem[],
  sessions: SessionReview[],
  messages: Message[],
): Item[] {
  const reviews: Item[] = [
    ...flows.map((r) => ({
      id: `flow-${r.id}`,
      kind: 'review' as const,
      title: r.flow_name,
      at: r.created_at,
      source: 'flow' as const,
      runId: r.id,
    })),
    ...sessions.map((s) => ({
      id: `session-${s.session.id}`,
      kind: 'review' as const,
      title: s.work.title,
      at: s.session.created_at,
      source: 'session' as const,
      review: s,
    })),
  ]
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
      },
    ]
  })
  const newest = (a: Item, b: Item) => b.at.localeCompare(a.at)
  return [...reviews.sort(newest), ...lines.sort(newest)]
}

/** Results show failures too: both are how a run ended. */
export const shows = (filter: Filter, item: Item) =>
  filter === 'all' || item.kind === filter || (filter === 'result' && item.kind === 'problem')

/** A long text cut for a one-line summary. */
export const clip = (text: string, max = 280) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** A row's kind colour: what needs you or failed is vermilion. */
export const KIND_COLOUR = {
  review: 'text-vermilion',
  problem: 'text-vermilion',
  result: 'text-group-job',
  reminder: 'text-group-personal',
}

export const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
