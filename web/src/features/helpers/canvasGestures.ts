import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react'
import type { Dispatch, SetStateAction } from 'react'
import {
  type Graph,
  type Refusal,
  type Specs,
  connect,
  moveNode,
  refusal,
  removeEdge,
  removeNode,
} from './graph'

type GestureProps = {
  graph: Graph
  specs: Specs
  readOnly?: boolean
  onGraph?: Dispatch<SetStateAction<Graph>>
  onSelect?: (s: { kind: 'node' | 'edge'; id: string }) => void
  onRefuse?: (why: Refusal) => void
}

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
    const port = (c.sourceHandle ?? 'out') as 'out' | 'true' | 'false'
    const r = connect(graph, c.source, port, c.target, specs)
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
  const isValidConnection = (c: Edge | Connection) =>
    !!c.source &&
    !!c.target &&
    refusal(graph, c.source, (c.sourceHandle ?? 'out') as string, c.target) === null
  return { onNodesChange, onEdgesChange, onConnect, isValidConnection }
}
