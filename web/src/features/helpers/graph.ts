import type { components } from '@/lib/api/schema'
import type { Tool } from '@/lib/tools'

type S = components['schemas']
export type Graph = S['Graph']
export type GraphNode = Graph['nodes'][number]
type GraphEdge = S['Edge']
/** Where a line meets a step on the canvas; null = the usual side (out right, in left). */
export type Side = NonNullable<GraphEdge['to_side']>
export type Sides = { from: Side | null; to: Side | null }
export type VersionSpec = S['VersionSpec']
export type MapEntry = S['MapEntry']
export type Issue = S['IssueOut']

/** Pure editing rules for the flow graph. The server validates everything again; these keep the
 *  editor from producing obviously broken graphs and tell the user why a connection is refused. */

export type Specs = ReadonlyMap<string, VersionSpec> // agent_version_id -> spec

// ponytail: one module-level table of the server's tools (GET /api/v1/tools, filled by
// useToolTable); pass it as an argument if two accounts ever share one page load.
const TOOLS = new Map<string, Tool>()
export const setTools = (list: readonly Tool[]) => {
  TOOLS.clear()
  for (const tool of list) TOOLS.set(tool.id, tool)
}
/** A tool the server has; undefined for one switched off since the flow was saved. */
export const toolOf = (id: string) => TOOLS.get(id)

/** Inputs whose text can be typed on a step (an allow-list, so never an address to open and never
 *  the engine's own list: the server refuses the rest too). */
const TYPEABLE = [
  'query',
  'department',
  'employer',
  'subject',
  'body',
  'to',
  'company',
  'title',
  'notes',
  'text',
] as const
type Typeable = (typeof TYPEABLE)[number]
export const typeableInputs = (tool: string): Typeable[] =>
  TYPEABLE.filter((name) => toolOf(tool)?.inputs.some((i) => i.name === name))
export const MAX_FIXED_CHARS = 500

/** The inputs of a step that some link maps: a link owns its input, so typed text is not used there. */
export const mappedInputs = (g: Graph, id: string) =>
  new Set(g.edges.filter((e) => e.to === id).flatMap((e) => e.map.map((m) => m.input)))

export function inputsOf(node: GraphNode, specs: Specs): { name: string; required: boolean }[] {
  switch (node.type) {
    case 'output':
      return node.fields.map((f) => ({ name: f.name, required: false }))
    case 'agent': {
      const own = (specs.get(node.agent_version_id)?.inputs ?? []).map((i) => ({
        name: i.name,
        required: i.required ?? true,
      }))
      // Every helper also takes "info" (backend graph.EXTRA_INPUT): anything can be handed to it.
      return specs.has(node.agent_version_id) && !own.some((i) => i.name === EXTRA_INPUT)
        ? [...own, { name: EXTRA_INPUT, required: false }]
        : own
    }
    case 'condition':
      return [{ name: 'value', required: true }]
    case 'transform':
      return [{ name: 'text', required: true }]
    case 'tool':
      return (toolOf(node.tool)?.inputs ?? []).map(({ name, required }) => ({ name, required }))
    default:
      return []
  }
}

export function outputsOf(node: GraphNode, specs: Specs): string[] {
  switch (node.type) {
    case 'input':
      return node.fields.map((f) => f.name)
    case 'agent': {
      const out = specs.get(node.agent_version_id)?.output
      if (!out) return []
      return out.kind === 'text' ? ['text'] : (out.fields ?? []).map((f) => f.name)
    }
    case 'condition':
      return ['value']
    case 'transform':
      return ['text']
    case 'tool':
      return [...(toolOf(node.tool)?.outputs ?? [])]
    default:
      return []
  }
}

export const EXTRA_INPUT = 'info'

export const newId = () => crypto.randomUUID()

/** Drag type of a tool dragged from the Add menu onto the canvas. */
export const TOOL_DRAG = 'application/x-step-tool'

export function addNode(g: Graph, node: GraphNode): Graph {
  if (g.nodes.length >= MAX_NODES) return g
  if (node.type === 'input' && g.nodes.some((n) => n.type === 'input')) return g
  if (node.type === 'output' && g.nodes.some((n) => n.type === 'output')) return g
  return { ...g, nodes: [...g.nodes, node] }
}

/** Removing a step removes every connection to it: no edge may point at nothing. */
export function removeNode(g: Graph, id: string): Graph {
  return {
    ...g,
    nodes: g.nodes.filter((n) => n.id !== id),
    edges: g.edges.filter((e) => e.from.node !== id && e.to !== id),
  }
}

export const moveNode = (g: Graph, id: string, x: number, y: number): Graph => ({
  ...g,
  nodes: g.nodes.map((n) => (n.id === id ? { ...n, position: { x, y } } : n)),
})

export const patchNode = (g: Graph, id: string, patch: Partial<GraphNode>): Graph => ({
  ...g,
  nodes: g.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as GraphNode) : n)),
})

function reaches(g: Graph, from: string, to: string): boolean {
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur === to) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const e of g.edges) if (e.from.node === cur) stack.push(e.to)
  }
  return false
}

export type Refusal =
  | 'same_step'
  | 'duplicate'
  | 'from_output'
  | 'to_input'
  | 'cycle'
  | 'too_many'
  | 'missing'
  | 'loading'

/** Why this connection cannot be made, or null. Shown to the user, never silently ignored. */
export function refusal(g: Graph, from: string, port: string, to: string): Refusal | null {
  const a = g.nodes.find((n) => n.id === from)
  const b = g.nodes.find((n) => n.id === to)
  if (!a || !b) return 'missing'
  if (from === to) return 'same_step'
  if (a.type === 'output') return 'from_output'
  if (b.type === 'input') return 'to_input'
  if (g.edges.length >= MAX_EDGES) return 'too_many'
  if (g.edges.some((e) => e.from.node === from && e.from.port === port && e.to === to))
    return 'duplicate'
  if (reaches(g, to, from)) return 'cycle'
  return null
}

/** Pre-fill what is obvious: same names map to each other; one output into one required input. */
export function autoMap(
  from: GraphNode,
  to: GraphNode,
  specs: Specs,
  taken: ReadonlySet<string>,
): MapEntry[] {
  const outs = outputsOf(from, specs)
  const ins = inputsOf(to, specs).filter((i) => !taken.has(i.name))
  const byName = ins.filter((i) => outs.includes(i.name))
  if (byName.length) return byName.map((i) => ({ input: i.name, value: `{{${i.name}}}` }))
  const required = ins.filter((i) => i.required)
  if (outs.length === 1 && required.length === 1)
    return [{ input: required[0].name, value: `{{${outs[0]}}}` }]
  if (to.type === 'output' && outs.length === 1 && ins.length === 1)
    return [{ input: ins[0].name, value: `{{${outs[0]}}}` }]
  // Nothing declared to fill: hand over what the step gave, labelled, through the optional input.
  if (to.type === 'agent' && ins.some((i) => i.name === EXTRA_INPUT) && outs.length)
    return [{ input: EXTRA_INPUT, value: outs.map((o) => `${o}: {{${o}}}`).join('\n') }]
  return []
}

/** `sides` (the canvas): linking two linked steps again moves their line, its mapping kept. */
export function connect(
  g: Graph,
  from: string,
  port: 'out' | 'true' | 'false',
  to: string,
  specs: Specs,
  sides?: Sides,
): { graph: Graph; edge?: GraphEdge; refused?: Refusal } {
  const old =
    sides && g.edges.find((e) => e.from.node === from && e.from.port === port && e.to === to)
  if (old) {
    const edge = { ...old, from: { ...old.from, side: sides.from }, to_side: sides.to }
    return { graph: { ...g, edges: g.edges.map((e) => (e === old ? edge : e)) }, edge }
  }
  const why = refusal(g, from, port, to)
  if (why) return { graph: g, refused: why }
  const a = g.nodes.find((n) => n.id === from)!
  const b = g.nodes.find((n) => n.id === to)!
  // A helper's inputs and outputs are only known once its spec has loaded: linking before that
  // would leave an empty mapping that never fills itself in.
  const unknown = (n: GraphNode) => n.type === 'agent' && !specs.has(n.agent_version_id)
  if (unknown(a) || unknown(b)) return { graph: g, refused: 'loading' }
  const taken = new Set(
    g.edges.filter((e) => e.to === to).flatMap((e) => e.map.map((m) => m.input)),
  )
  const edge: GraphEdge = {
    id: newId(),
    from: { node: from, port, side: sides?.from ?? null },
    to,
    map: autoMap(a, b, specs, taken),
    to_side: sides?.to ?? null,
  }
  return { graph: { ...g, edges: [...g.edges, edge] }, edge }
}

export const removeEdge = (g: Graph, id: string): Graph => ({
  ...g,
  edges: g.edges.filter((e) => e.id !== id),
})

export const setMap = (g: Graph, id: string, map: MapEntry[]): Graph => ({
  ...g,
  edges: g.edges.map((e) => (e.id === id ? { ...e, map } : e)),
})

/** Model calls a run can make: one per helper plus what each tool says it uses (backend flows.ai_calls).
 *  A helper that may call its tools in runs adds its planning call and, at most, MAX_PICKS of its
 *  costliest tool (backend helpers.runner.usable: served reads with no daily cap, and the page
 *  reader, which uses no AI itself). */
export const aiCalls = (g: Graph, specs: Specs = new Map()) =>
  g.nodes.reduce(
    (sum, n) =>
      sum +
      (n.type === 'agent'
        ? 1 + toolCalls(specs.get(n.agent_version_id))
        : n.type === 'tool'
          ? (toolOf(n.tool)?.ai_uses ?? 0)
          : 0),
    0,
  )

const MAX_PICKS = 2 // backend helpers.runner.MAX_PICKS
function toolCalls(spec: VersionSpec | undefined): number {
  if (!spec?.run_tools) return 0
  const usable = (spec.tools ?? [])
    .map(toolOf)
    .filter((t) => (t?.mcp && t.effect === 'read' && t.daily_cap === null) || t?.id === 'read_page')
  if (!usable.length) return 0
  return 1 + MAX_PICKS * Math.max(...usable.map((t) => t?.ai_uses ?? 0))
}

/** Copy steps with fresh ids and the connections between them remapped (paste / duplicate). */
export function cloneNodes(g: Graph, ids: string[], dx = 40, dy = 40): Graph {
  const room = MAX_NODES - g.nodes.length
  const picked = g.nodes
    .filter((n) => ids.includes(n.id) && n.type !== 'input' && n.type !== 'output')
    .slice(0, Math.max(room, 0))
  const map = new Map(picked.map((n) => [n.id, newId()]))
  const copies = picked.map((n) => ({
    ...n,
    id: map.get(n.id)!,
    position: { x: (n.position?.x ?? 0) + dx, y: (n.position?.y ?? 0) + dy },
  })) as GraphNode[]
  const edges = g.edges
    .filter((e) => map.has(e.from.node) && map.has(e.to))
    .map((e) => ({
      ...e,
      id: newId(),
      from: { ...e.from, node: map.get(e.from.node)! },
      to: map.get(e.to)!,
    }))
  return { ...g, nodes: [...g.nodes, ...copies], edges: [...g.edges, ...edges] }
}

export function emptyGraph(inputName: string, outputName: string, labels: [string, string]): Graph {
  return {
    schema_version: 1,
    scope: [],
    nodes: [
      {
        type: 'input',
        id: newId(),
        position: { x: 0, y: 120 },
        fields: [{ name: inputName, label: labels[0], required: true }],
      },
      {
        type: 'output',
        id: newId(),
        position: { x: 680, y: 120 },
        fields: [{ name: outputName, label: labels[1], required: true }],
      },
    ],
    edges: [],
  }
}

/** Only Start and Result, nothing linked: the editor shows the first step to take, not errors. */
export const isBlank = (g: Graph) => g.nodes.length <= 2 && g.edges.length === 0

/** Slots a just-added step at the end of a simple Start → … → Result line: what fed the Result now
 *  feeds the step, and the step feeds the Result, laid out again. A flow that branches, a condition
 *  step, or any refused link leaves the graph as it was (the step is added unlinked, as before). */
export function chain(g: Graph, id: string, specs: Specs): Graph {
  const start = g.nodes.find((n) => n.type === 'input')
  const out = g.nodes.find((n) => n.type === 'output')
  const step = g.nodes.find((n) => n.id === id)
  if (!start || !out || !step || step.type === 'condition') return g
  const into = g.edges.filter((e) => e.to === out.id)
  if (into.length > 1 || (!into.length && g.edges.some((e) => e.from.node === start.id))) return g
  const from = into[0]?.from ?? { node: start.id, port: 'out' as const }
  const a = connect(into[0] ? removeEdge(g, into[0].id) : g, from.node, from.port, id, specs)
  const b = a.edge && connect(a.graph, id, 'out', out.id, specs)
  return b?.edge ? autoLayout(b.graph) : g
}

/** Execution order for display (the same rule as the server: a step comes after its sources). */
export function orderOf(g: Graph): string[] {
  const indeg = new Map(g.nodes.map((n) => [n.id, 0]))
  for (const e of g.edges) if (indeg.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1)
  const ready = g.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id)
  const out: string[] = []
  while (ready.length) {
    const id = ready.shift()!
    out.push(id)
    for (const e of g.edges)
      if (e.from.node === id) {
        indeg.set(e.to, (indeg.get(e.to) ?? 1) - 1)
        if (indeg.get(e.to) === 0) ready.push(e.to)
      }
  }
  // A cycle (the server reports it) leaves some steps out: show them last, never lose them.
  return [...out, ...g.nodes.map((n) => n.id).filter((id) => !out.includes(id))]
}

/** Left-to-right layers by distance from the start; steps in a layer are stacked, and lines go back
 *  to the left and right sides. */
export function autoLayout(g: Graph, dx = 320, dy = 130): Graph {
  const depth = new Map<string, number>()
  for (const id of orderOf(g)) {
    const into = g.edges.filter((e) => e.to === id).map((e) => depth.get(e.from.node) ?? 0)
    depth.set(id, into.length ? Math.max(...into) + 1 : 0)
  }
  const rows = new Map<number, number>()
  return {
    ...g,
    nodes: g.nodes.map((n) => {
      const d = depth.get(n.id) ?? 0
      const r = rows.get(d) ?? 0
      rows.set(d, r + 1)
      return { ...n, position: { x: d * dx, y: r * dy } }
    }),
    edges: g.edges.map((e) => ({ ...e, from: { ...e.from, side: null }, to_side: null })),
  }
}

/** What a person types, as a name the server accepts (backend helpers/schemas.NAME). */
export const toName = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 32)

/** First unused `prefix_N`: a removed row never makes the next added one collide. */
export const freeName = (prefix: string, taken: string[]) => {
  let n = taken.length + 1
  while (taken.includes(`${prefix}_${n}`)) n++
  return `${prefix}_${n}`
}

/** Ids for a "Send to…" list: the Result step always last, the rest keep their order. */
export function resultLast(g: Graph, ids: string[]): string[] {
  const isOut = (id: string) => g.nodes.find((n) => n.id === id)?.type === 'output'
  return [...ids.filter((id) => !isOut(id)), ...ids.filter(isOut)]
}

/** A step's own name. */
export const typeKey = (type: GraphNode['type']) => `helpers.node.${type}` as const

/** Limits the server enforces (backend/src/recruitai/modules/agents/helpers/schemas.py and flows/graph.py).
 *  The UI uses them only as hints; backend/tests/unit/test_flow_graph.py fails if they drift. */
export const MAX_INPUT_CHARS = 20_000
export const MAX_INPUTS = 6
export const MAX_FIELDS = 12
export const MAX_NODES = 15
export const MAX_EDGES = 30
export const MAX_HELPERS = 20 // backend service.MAX_AGENTS_PER_ORG
export const MAX_SCHEDULES = 5 // backend schedules.MAX_SCHEDULES_PER_ORG
