import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react'
import type { Dispatch, SetStateAction } from 'react'
import {
  type Graph,
  type Refusal,
  type Side,
  type Specs,
  connect,
  moveNode,
  refusal,
  removeEdge,
  removeNode,
} from './graph'

/** The exit a line leaves by: a condition's Yes or No, else the step's one output. */
const portOf = (c: Edge | Connection) =>
  c.sourceHandle === 'true' || c.sourceHandle === 'false' ? c.sourceHandle : 'out'

type GestureProps = {
  graph: Graph
  specs: Specs
  readOnly?: boolean
  onGraph?: Dispatch<SetStateAction<Graph>>
  onSelect?: (s: { kind: 'node' | 'edge'; id: string }) => void
  onRefuse?: (why: Refusal) => void
}

const sideOf = (handle?: string | null): Side | null =>
  handle === 'top' || handle === 'bottom' ? handle : null

/** Canvas gestures turned into the same pure graph edits the Steps list uses. */
export function gestures<N extends Node, E extends Edge>(p: GestureProps) {
  const { graph, specs, readOnly } = p
  const onNodesChange = (changes: NodeChange<N>[]) => {
    if (readOnly || !p.onGraph) return
    for (const c of changes)
      if (c.type === 'select' && c.selected) p.onSelect?.({ kind: 'node', id: c.id })
    // applied on top of the latest graph, so two gestures in one frame cannot lose each other
    p.onGraph((g) => {
      let next = g
      for (const c of changes) {
        if (c.type === 'position' && c.position)
          next = moveNode(next, c.id, c.position.x, c.position.y)
        else if (c.type === 'remove') {
          const n = next.nodes.find((x) => x.id === c.id)
          if (n && n.type !== 'input' && n.type !== 'output') next = removeNode(next, c.id)
        }
      }
      return next === g ? g : next
    })
  }

  const onConnect = (c: Connection) => {
    if (readOnly || !p.onGraph || !c.source || !c.target) return
    const r = connect(graph, c.source, portOf(c), c.target, specs, {
      from: sideOf(c.sourceHandle),
      to: sideOf(c.targetHandle),
    })
    if (r.refused) p.onRefuse?.(r.refused)
    else {
      p.onGraph(r.graph)
      if (r.edge) p.onSelect?.({ kind: 'edge', id: r.edge.id })
    }
  }

  const onEdgesChange = (changes: EdgeChange<E>[]) => {
    if (readOnly || !p.onGraph) return
    for (const c of changes)
      if (c.type === 'select' && c.selected) p.onSelect?.({ kind: 'edge', id: c.id })
    p.onGraph((g) => {
      let next = g
      for (const c of changes) if (c.type === 'remove') next = removeEdge(next, c.id)
      return next === g ? g : next
    })
  }
  // a top or bottom dot goes both ways (loose mode), so the left dot as an exit, the right one as an
  // entrance and a condition's top or bottom as an exit (Yes or No?) are refused here
  const isValidConnection = (c: Edge | Connection) => {
    if (!c.source || !c.target || c.sourceHandle === 'in') return false
    if (['out', 'true', 'false'].includes(c.targetHandle ?? '')) return false
    const from = graph.nodes.find((n) => n.id === c.source)
    if (from?.type === 'condition' && sideOf(c.sourceHandle)) return false
    const why = refusal(graph, c.source, portOf(c), c.target)
    return why === null || why === 'duplicate' // linked already: the line moves to these sides
  }
  return { onNodesChange, onEdgesChange, onConnect, isValidConnection }
}
