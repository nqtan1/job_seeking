import type { components } from '@/lib/api/schema'
import type { RunStep } from '@/lib/useRunEvents'
import type { Tool } from '@/lib/tools'

type S = components['schemas']
export type Graph = S['Graph']
type Edge = S['Edge']
type MapEntry = S['MapEntry']
type Ends = S['InputNode'] | S['OutputNode']
/** A tool step as the step editor sends it: `settings` only, never the old canvas's copies
 *  (`fixed`, `minutes`, `flow_id`), which the server would take over `settings`. */
export type Step = Pick<S['ToolNode'], 'id' | 'type' | 'tool' | 'settings' | 'position'>
export type Value = Step['settings'][string]
export type Line = {
  input: S['InputNode']
  steps: Step[]
  output: S['OutputNode']
  scope: Graph['scope']
}
export type Tools = ReadonlyMap<string, Tool>

const asStep = (n: S['ToolNode']): Step => ({
  id: n.id,
  type: 'tool',
  tool: n.tool,
  settings: n.settings ?? {},
  position: n.position,
})

/** The flow as a plain list Start → steps → Result, or null when it is something the list cannot
 *  show (helpers, conditions, branches, half-linked steps): that one stays in the full editor. */
export function lineOf(g: Graph): Line | null {
  const { scope } = g
  const input = g.nodes.find((n) => n.type === 'input')
  const output = g.nodes.find((n) => n.type === 'output')
  const tools = g.nodes.filter((n) => n.type === 'tool')
  if (!input || !output || tools.length + 2 !== g.nodes.length) return null
  if (!g.edges.length) return { input, output, steps: tools.map(asStep), scope }
  const next = new Map<string, string>()
  for (const e of g.edges) {
    if (e.from.port !== 'out' || next.has(e.from.node)) return null
    next.set(e.from.node, e.to)
  }
  const steps: Step[] = []
  let at = next.get(input.id)
  while (at && at !== output.id) {
    const n = tools.find((x) => x.id === at)
    if (!n || steps.some((s) => s.id === at)) return null
    steps.push(asStep(n))
    at = next.get(at)
  }
  const whole = at === output.id && steps.length === tools.length
  return whole && g.edges.length === steps.length + 1 ? { input, output, steps, scope } : null
}

/** A new flow: one Start field and one Result field, no step yet. */
export function blankLine(labels: { input: string; output: string }): Line {
  const end = (type: 'input' | 'output', name: string, label: string) => ({
    id: crypto.randomUUID(),
    type,
    position: { x: 0, y: 0 },
    fields: [{ name, label, required: type === 'output' }],
  })
  return {
    input: end('input', 'topic', labels.input) as S['InputNode'],
    steps: [],
    output: end('output', 'result', labels.output) as S['OutputNode'],
    scope: [],
  }
}

const outputsOf = (n: Ends | Step, tools: Tools) =>
  n.type === 'tool' ? (tools.get(n.tool)?.outputs ?? []) : n.fields.map((f) => f.name)

/** What `dst` needs from the step before it: the Result's fields, a tool's required inputs. */
const wantsOf = (n: Ends | Step, tools: Tools) =>
  n.type === 'tool'
    ? (tools.get(n.tool)?.inputs ?? []).filter((i) => i.required).map((i) => i.name)
    : n.fields.map((f) => f.name)

/** The link between two neighbours: the old link's map stays (minus inputs now typed on the step);
 *  a needed input still unfed takes the same-named output, else the first one. */
function link(src: Ends | Step, dst: Ends | Step, old: Edge[], tools: Tools): Edge {
  const prev = old.find((e) => e.from.node === src.id && e.to === dst.id)
  const typed = dst.type === 'tool' ? dst.settings : {}
  const kept = (prev?.map ?? []).filter((m) => !(m.input in typed))
  const outs = outputsOf(src, tools)
  const added: MapEntry[] = outs.length
    ? wantsOf(dst, tools)
        .filter((name) => !(name in typed) && !kept.some((m) => m.input === name))
        .map((name) => ({ input: name, value: `{{${outs.includes(name) ? name : outs[0]}}}` }))
    : []
  return {
    id: prev?.id ?? crypto.randomUUID(),
    from: { node: src.id, port: 'out' },
    to: dst.id,
    map: [...kept, ...added],
  }
}

/** The list back into the graph the server stores (schema 2): steps in list order, each linked to
 *  the next, laid out left to right so the old canvas still draws it. */
export function graphOf(line: Line, old: Edge[], tools: Tools): Graph {
  const chain = [line.input, ...line.steps, line.output]
  return {
    schema_version: 2,
    scope: line.scope,
    nodes: chain.map((n, i) => ({ ...n, position: { x: i * 320, y: 120 } })) as Graph['nodes'],
    edges: chain.slice(1).map((dst, i) => link(chain[i], dst, old, tools)),
  }
}

export const newStep = (tool: string): Step => ({
  id: crypto.randomUUID(),
  type: 'tool',
  tool,
  settings: {},
  position: { x: 0, y: 0 },
})

/** Swap a step with its neighbour (`by` = -1 up, 1 down); out of range leaves the list as it is. */
export function move(steps: Step[], id: string, by: -1 | 1): Step[] {
  const i = steps.findIndex((s) => s.id === id)
  const j = i + by
  if (i < 0 || j < 0 || j >= steps.length) return steps
  const out = [...steps]
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}

/** Move the item at `from` so it ends at index `to`; out of range leaves the list as it is. */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = [...list]
  out.splice(to, 0, out.splice(from, 1)[0])
  return out
}

/** Move the step `id` so it ends at index `to`. */
export const moveTo = (steps: Step[], id: string, to: number) =>
  reorder(
    steps,
    steps.findIndex((s) => s.id === id),
    to,
  )

/** The list with `item` inserted at index `at` (clamped to the ends). */
export function insertAt<T>(list: T[], item: T, at: number): T[] {
  const i = Math.max(0, Math.min(at, list.length))
  return [...list.slice(0, i), item, ...list.slice(i)]
}

/** A drop between rows is a gap number 0..n; the item's final index once it left its old place. */
export const finalIndex = (from: number, gap: number) => (gap > from ? gap - 1 : gap)

export const STEP_MIME = 'application/x-step-id'
export const TOOL_MIME = 'application/x-step-tool'

/** What a step's form sent, into its settings: an emptied value is removed (unset). */
export function applySettings(step: Step, changed: Record<string, unknown>): Step {
  const settings = { ...step.settings }
  for (const [k, v] of Object.entries(changed)) {
    if (v === '' || v === null || v === undefined) delete settings[k]
    else settings[k] = v as Value
  }
  return { ...step, settings }
}

/** Live steps placed on the flow's nodes by the graph step each event names (contracts §4). */
export function placeSteps(chain: (Ends | Step)[], steps: RunStep[]): Map<string, RunStep> {
  const ids = new Set(chain.map((n) => n.id))
  const out = new Map<string, RunStep>()
  for (const s of steps) if (s.node_id && ids.has(s.node_id)) out.set(s.node_id, s)
  return out
}

/** A text action (the Daybook's red link-button): keyboard reachable, visible focus. */
export const ACT =
  't-ui min-h-11 rounded-(--control-radius) px-1 font-semibold text-vermilion outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion disabled:text-soft disabled:no-underline'
