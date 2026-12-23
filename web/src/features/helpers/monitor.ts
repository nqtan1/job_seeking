import type { useT } from '@/i18n'
import { toolText } from '@/lib/tools'
import type { Handoff, Run, Step } from './api'
import { type Graph, type GraphNode, mappedInputs } from './graph'
import { seconds } from './lib'

type T = ReturnType<typeof useT>

/** How long a run took: its own clock, else the sum of its steps. */
export function durationMs(run: Run): number | null {
  if (run.started_at && run.finished_at)
    return new Date(run.finished_at).getTime() - new Date(run.started_at).getTime()
  const sum = run.steps.reduce((n, s) => n + (s.latency_ms ?? 0), 0)
  return sum > 0 ? sum : null
}

/** "Started 14:02:11" for a run being watched; its date and time once it is a record. */
export const startedText = (run: Run, t: T, locale: string, live = false) => {
  const at = new Date(run.started_at ?? run.created_at)
  return live
    ? t('helpers.monitor.started', { time: at.toLocaleTimeString(locale) })
    : at.toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
}

/** One short line for a step (Live view): what a running step is doing now, from its last event
 *  (ADR 0045), a tick and its time when done, the reason when it failed, else its status. */
export function nowDoing(
  step: Step,
  node: GraphNode | undefined,
  t: T,
  errText: (code: string | null | undefined) => string,
): string {
  if (step.status === 'done')
    return `✓ ${t('helpers.run.status.done')}${step.latency_ms != null ? ` · ${seconds(step.latency_ms)}` : ''}`
  if (step.status === 'failed') return errText(step.error_code)
  if (step.status !== 'running') return t(`helpers.run.status.${step.status}`)
  const last = step.events?.at(-1)
  const tool = last?.status === 'running' && last.kind === 'tool' ? last.tool : undefined
  if (tool) return t('helpers.monitor.tool', { tool: toolText(t, tool, 'name') })
  if (last?.status === 'running' && last.kind === 'plan') return t('helpers.monitor.planning')
  if (last?.status === 'running' && last.kind === 'answer') return t('helpers.monitor.writing')
  if (node?.type === 'tool')
    return t('helpers.monitor.tool', { tool: toolText(t, node.tool, 'name') })
  return t('helpers.monitor.working')
}

/** What a step received: the text typed on it that no link overrides, then what links handed it. */
export function stepInput(
  graph: Graph,
  node: GraphNode | undefined,
  received: Handoff[],
): Record<string, unknown> {
  const mapped = node ? mappedInputs(graph, node.id) : new Set<string>()
  const typed =
    node?.type === 'tool'
      ? Object.fromEntries(Object.entries(node.fixed ?? {}).filter(([k, v]) => v && !mapped.has(k)))
      : {}
  return Object.assign(typed, ...received.map((h) => h.payload)) as Record<string, unknown>
}

/** What to open first: the failed step, the running one, else the result of a finished run
 *  (when `result`), else the last real step. */
export function firstPick(
  rows: string[],
  steps: ReadonlyMap<string, Step>,
  graph: Graph,
  run: Run,
  result = true,
) {
  const typeOf = (id: string) => graph.nodes.find((n) => n.id === id)?.type
  const work = (id: string) => typeOf(id) !== 'input' && typeOf(id) !== 'output'
  return (
    rows.find((id) => steps.get(id)?.status === 'failed') ??
    rows.find((id) => steps.get(id)?.status === 'running') ??
    (result && run.status === 'done' ? rows.find((id) => typeOf(id) === 'output') : undefined) ??
    [...rows].reverse().find((id) => work(id) && steps.get(id)?.status === 'done') ??
    rows.at(-1)
  )
}
