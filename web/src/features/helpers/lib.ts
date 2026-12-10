import { useMemo, useSyncExternalStore } from 'react'
import { registerMessages, useT } from '@/i18n'
import { type Agent, type RunListItem, useAllRuns } from './api'
import type { AvatarSpec } from './avatar'
import type { Graph } from './graph'
import { helpers } from '@/i18n/messages/helpers'
import { steps } from '@/i18n/messages/steps'

/** Display names and characters for the steps. Wiring never reads these: a name can repeat or
 *  change without touching a connection. Two copies of one helper get "·2" so they stay apart. */
export function useLabels(graph: Graph | undefined, agents: Agent[] | undefined) {
  const t = useT()
  return useMemo(() => {
    const titles = new Map<string, string>()
    const avatars = new Map<string, AvatarSpec>()
    const seen = new Map<string, number>()
    for (const n of graph?.nodes ?? []) {
      if (n.type !== 'agent') {
        titles.set(n.id, t(`helpers.node.${n.type}`))
        continue
      }
      const a = agents?.find((x) => x.id === n.agent_id)
      const count = (seen.get(n.agent_id) ?? 0) + 1
      seen.set(n.agent_id, count)
      titles.set(n.id, `${a?.name ?? t('helpers.unavailable')}${count > 1 ? ` ·${count}` : ''}`)
      if (a) avatars.set(n.id, a.avatar)
    }
    return { titles, avatars }
  }, [graph, agents, t])
}

/** "1.2 s" under a minute, "2 min 5 s" beyond; "< 0.1 s" instead of a misleading "0.0 s". */
export function seconds(ms: number): string {
  if (ms < 100) return '< 0.1 s'
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`
}

/** An unsent draft survives a reload. Per-viewer convenience only: every access is guarded
 *  (private windows and blocked storage throw), and the page works without it. */
export function loadDraft<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

export function saveDraft(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* full or blocked: the draft is simply not kept */
  }
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    /* nothing to clear */
  }
}

/** Each flow's last run. Runs come newest first, so the first one seen for a flow is its last. */
export function useLastRuns() {
  const runs = useAllRuns({})
  const last = new Map<string, RunListItem>()
  for (const r of runs.data?.pages.flat() ?? []) if (!last.has(r.flow_id)) last.set(r.flow_id, r)
  return last
}

/** Lists longer than this get a filter box. */
export const SEARCH_FROM = 6

/** Does any of `texts` contain the typed filter (any case, surrounding spaces ignored)? */
export const matches = (query: string, ...texts: (string | null | undefined)[]) => {
  const q = query.trim().toLowerCase()
  return !q || texts.some((x) => x?.toLowerCase().includes(q))
}

/** Hover lift of a gallery card: moves only transform and shadow, and not at all when motion is reduced. */
export const LIFT =
  'transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0'

// Imported by every Helpers page: the translations ship with the (lazy) pages, not the entry bundle.
registerMessages(helpers, steps)

const WIDE = '(min-width: 1024px)'
const wideNow = () => window.matchMedia?.(WIDE).matches === true
const onWide = (change: () => void) => {
  const query = window.matchMedia?.(WIDE)
  query?.addEventListener('change', change)
  return () => query?.removeEventListener('change', change)
}

/** Desktop layout (panel beside the list) or phone (details under the row); follows a resize. */
export const useWide = () => useSyncExternalStore(onWide, wideNow)
