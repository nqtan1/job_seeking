import '@xyflow/react/dist/style.css'
import {
  Background,
  BaseEdge,
  ConnectionMode,
  Controls,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  useReactFlow,
} from '@xyflow/react'
import {
  type DragEvent,
  type Dispatch,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useT } from '@/i18n'
import { toolText, useToolsStatus } from '@/lib/tools'
import { ToolHealthDot } from './ToolHealth'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { type AvatarSpec, type Mood, PALETTES } from '@/components/agent/lib'
import {
  type Graph,
  type GraphNode,
  type Refusal,
  type Specs,
  MAX_NODES,
  TOOL_DRAG,
  addNode,
  mappedInputs,
  newId,
  outputsOf,
  typeKey,
} from './graph'
import { gestures } from './canvasGestures'
import { KIND } from './nodeKind'

export type Selection = { kind: 'node' | 'edge'; id: string } | null

type StepData = {
  node: GraphNode
  title: string
  avatar?: AvatarSpec
  mood: Mood
  statusLabel: string
  outs: string[]
  typed?: string // text typed on the step that no link overrides
  [k: string]: unknown
}
type FlowEdgeData = {
  packet?: number
  accent: string
  light: string
  dark: string
  label: string
  [k: string]: unknown
}

const KIND_HEX: Record<GraphNode['type'], [string, string]> = {
  input: ['#059669', '#34d399'],
  output: ['#4f46e5', '#a5b4fc'],
  condition: ['#b45309', '#fbbf24'],
  transform: ['#64748b', '#cbd5e1'],
  tool: ['#0f766e', '#5eead4'],
  agent: ['#64748b', '#cbd5e1'],
}
const paletteOf = (a?: AvatarSpec) => PALETTES[a?.palette ?? 8] ?? PALETTES[8]
/** [on light, on dark] accent of a step: its helper's palette, or the colour of its kind. */
const colorsOf = (n: GraphNode | undefined, a?: AvatarSpec): [string, string] =>
  n && n.type !== 'agent' ? KIND_HEX[n.type] : [paletteOf(a).accent, paletteOf(a).fill]

/** Follows the app theme (a class on <html>), so colours that must be hex re-render on a switch. */
function useDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  useEffect(() => {
    const el = document.documentElement
    const mo = new MutationObserver(() => setDark(el.classList.contains('dark')))
    mo.observe(el, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])
  return dark
}

function StepNode({ data, selected }: NodeProps<Node<StepData>>) {
  const n = data.node
  const t = useT()
  const { icon: Icon, cls } = KIND[n.type]
  const p = paletteOf(data.avatar)
  // top and bottom let a line in or out, but only in for Result and for a condition (Yes or No?)
  const sideType = n.type === 'output' || n.type === 'condition' ? 'target' : 'source'
  const health = useToolsStatus().data?.tools // one cached query for every step
  return (
    <div
      style={
        n.type === 'agent'
          ? ({ '--kl': p.accent, '--kd': p.fill } as React.CSSProperties)
          : undefined
      }
      className={`kind ${cls} step-node relative w-[220px] rounded-xl border bg-card py-2.5 pr-3 pl-4 text-card-foreground shadow-sm`}
      data-selected={!!selected}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1.5 rounded-l-xl"
        style={{ background: 'var(--k)' }}
      />
      {n.type !== 'input' && <Handle type="target" position={Position.Left} id="in" />}
      {[Position.Top, Position.Bottom].map((side) => (
        <Handle key={side} type={sideType} position={side} id={side} />
      ))}
      <p
        className="flex items-center gap-1 text-[10px] font-semibold tracking-wider uppercase"
        style={{ color: 'var(--k)' }}
      >
        <Icon aria-hidden className="size-3" />
        {t(typeKey(n.type))}
      </p>
      <div className="mt-1.5 flex items-center gap-2.5">
        {data.avatar && <AgentAvatar spec={data.avatar} mood={data.mood} size={36} />}
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm leading-tight font-medium">
            <span className="truncate">{data.title}</span>
            {n.type === 'tool' && <ToolHealthDot health={health?.[n.tool]} />}
          </p>
          <p
            className={`mt-0.5 truncate text-xs ${data.mood === 'thinking' ? 'text-primary motion-safe:animate-pulse' : 'text-muted-foreground'}`}
            title={data.statusLabel}
          >
            {data.statusLabel}
          </p>
        </div>
      </div>
      {data.outs.length > 0 && n.type !== 'output' && (
        <p className="mt-1.5 truncate font-mono text-[10px] text-muted-foreground">
          → {data.outs.slice(0, 3).join(', ')}
          {data.outs.length > 3 ? ` +${data.outs.length - 3}` : ''}
        </p>
      )}
      {data.typed && <p className="mt-1.5 truncate text-[11px] font-medium">“{data.typed}”</p>}
      {n.type === 'condition' ? (
        <>
          <Handle type="source" position={Position.Right} id="true" style={{ top: '30%' }} />
          <Handle type="source" position={Position.Right} id="false" style={{ top: '70%' }} />
        </>
      ) : (
        n.type !== 'output' && <Handle type="source" position={Position.Right} id="out" />
      )}
    </div>
  )
}

function FlowEdge(p: EdgeProps<Edge<FlowEdgeData>>) {
  const [path, lx, ly] = getBezierPath({ ...p, curvature: 0.3 })
  const accent = p.data?.accent ?? '#64748b'
  return (
    <>
      <BaseEdge
        id={p.id}
        path={path}
        markerEnd={p.markerEnd}
        className="flow-edge"
        style={
          {
            '--el': p.data?.light,
            '--ed': p.data?.dark,
            stroke: 'var(--el)',
            strokeWidth: p.selected ? 3 : 2,
            strokeLinecap: 'round',
          } as React.CSSProperties
        }
      />
      {p.data?.packet ? (
        <circle key={p.data.packet} r="6" fill={accent} stroke="white" strokeWidth="2">
          <animateMotion
            dur="0.7s"
            repeatCount="1"
            fill="freeze"
            path={path}
            keyPoints="0;1"
            keyTimes="0;1"
            calcMode="spline"
            keySplines="0.45 0 0.25 1"
          />
        </circle>
      ) : null}
      {p.data?.label ? (
        <EdgeLabelRenderer>
          <span
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            className={`pointer-events-none absolute rounded-full bg-card px-2 py-0.5 text-[11px] leading-4 font-medium text-muted-foreground shadow-sm ring-1 ${p.selected ? 'ring-ring' : 'ring-border'}`}
          >
            {p.data.label}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}

/** One quiet line under the title: what the step holds, never a repeat of its kind. */
function subtitleOf(n: GraphNode, t: ReturnType<typeof useT>): string {
  switch (n.type) {
    case 'input':
    case 'output':
      return n.fields.map((f) => f.name).join(', ')
    case 'condition':
      return `${t(`helpers.cond.${n.op}`)} “${n.value}”`
    case 'transform':
      return t(`helpers.transform.${n.op}`)
    case 'tool':
      return toolText(t, n.tool, 'short')
    default:
      return t('helpers.node.agent')
  }
}
const MIN_FIT = 0.7 // never smaller than this: a readable step beats seeing every step at once
const NODE_W = 220
const NODE_H = 90
const nodeTypes = { step: StepNode }
const edgeTypes = { flow: FlowEdge }

type CanvasProps = {
  graph: Graph
  specs: Specs
  titles: ReadonlyMap<string, string>
  avatars: ReadonlyMap<string, AvatarSpec>
  /** Per step; leave empty when editing. */
  moods?: ReadonlyMap<string, Mood>
  /** edge id → a counter that restarts its packet animation */
  packets?: ReadonlyMap<string, number>
  statusLabels?: ReadonlyMap<string, string>
  selection: Selection
  readOnly?: boolean
  /** Change it to re-fit the view (after an auto-arrange). */
  fitSignal?: number
  onGraph?: Dispatch<SetStateAction<Graph>>
  onSelect?: (s: Selection) => void
  onRefuse?: (why: Refusal) => void
}

/** The visual editor. The graph is the single source of truth: React Flow only displays it and
 *  reports gestures, which are turned into the same pure graph edits the Steps list uses. */
export default function Canvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  )
}

function Inner(p: CanvasProps) {
  const t = useT()
  const { readOnly } = p
  const { box, fit } = useFit(p.graph, p.fitSignal)
  const nodes = useStepNodes(p)
  const edges = useFlowEdges(p)
  const drop = useToolDrop(p)
  const { onNodesChange, onEdgesChange, onConnect, isValidConnection } = gestures<
    Node<StepData>,
    Edge<FlowEdgeData>
  >(p)

  return (
    <div
      ref={box}
      className="flow-canvas h-[clamp(20rem,55dvh,44rem)] w-full overflow-hidden rounded-xl border bg-muted/30"
      role="application"
      aria-label={t('helpers.view.canvas')}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={fit}
        proOptions={{ hideAttribution: true }} // MIT licence: the attribution is optional
        minZoom={0.5}
        maxZoom={1.5}
        connectionMode={ConnectionMode.Loose} // the top and bottom dots are both exit and entrance
        nodesConnectable={!readOnly}
        elementsSelectable
        deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onPaneClick={() => p.onSelect?.(null)}
        {...drop}
      >
        <Background gap={22} size={1.2} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}

/** A tool dragged from the Add menu lands where it is dropped (not linked: the person wires it). */
function useToolDrop(p: CanvasProps) {
  const { screenToFlowPosition } = useReactFlow()
  if (p.readOnly) return {}
  return {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(TOOL_DRAG)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDrop: (e: DragEvent) => {
      const tool = e.dataTransfer.getData(TOOL_DRAG)
      if (!tool) return
      e.preventDefault()
      if (p.graph.nodes.length >= MAX_NODES) return p.onRefuse?.('too_many')
      const at = screenToFlowPosition({ x: e.clientX, y: e.clientY })
      const id = newId()
      const position = { x: at.x - NODE_W / 2, y: at.y - NODE_H / 2 }
      const node = {
        type: 'tool',
        fixed: {},
        settings: {},
        id,
        tool,
        position,
        ...(tool === 'wait' && { minutes: 60 }),
      } as GraphNode
      p.onGraph?.((g) => addNode(g, node))
      p.onSelect?.({ kind: 'node', id })
    },
  }
}

/** Re-fit after an auto-arrange and whenever a step is added, so steps never end up tiny or
 *  off-screen. The short wait lets React Flow measure the new node first. */
function useFit(graph: Graph, fitSignal: number | undefined) {
  const { setViewport } = useReactFlow()
  const box = useRef<HTMLDivElement>(null)
  const count = graph.nodes.length
  const fit = () => {
    const el = box.current
    if (!el || count === 0) return
    const xs = graph.nodes.map((n) => n.position.x)
    const ys = graph.nodes.map((n) => n.position.y)
    const w = Math.max(...xs) - Math.min(...xs) + NODE_W
    const h = Math.max(...ys) - Math.min(...ys) + NODE_H
    const pad = 24
    const fits = Math.min((el.clientWidth - 2 * pad) / w, (el.clientHeight - 2 * pad) / h)
    const zoom = Math.max(MIN_FIT, Math.min(1, fits))
    // too wide for the box: start at the left edge (Start) and let the person pan; else centre
    const x = w * zoom > el.clientWidth - 2 * pad ? pad : (el.clientWidth - w * zoom) / 2
    const y = h * zoom > el.clientHeight - 2 * pad ? pad : (el.clientHeight - h * zoom) / 2
    setViewport(
      { x: x - Math.min(...xs) * zoom, y: y - Math.min(...ys) * zoom, zoom },
      { duration: 200 },
    )
  }
  const seen = useRef(count)
  const fitNow = useRef(fit)
  useEffect(() => {
    fitNow.current = fit // the latest graph is read when the timer fires
  })
  useEffect(() => {
    const grew = count > seen.current
    seen.current = count
    if (!grew && !fitSignal) return
    const id = setTimeout(() => fitNow.current(), 60)
    return () => clearTimeout(id)
  }, [fitSignal, count])

  return { box, fit }
}

function useStepNodes(p: CanvasProps): Node<StepData>[] {
  const t = useT()
  const { graph, readOnly } = p
  return useMemo(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: 'step',
        // the minimap reads these (the editor ignores dimension changes: the graph owns the nodes)
        initialWidth: 220,
        initialHeight: 72,
        position: { x: n.position?.x ?? 0, y: n.position?.y ?? 0 },
        selected: p.selection?.kind === 'node' && p.selection.id === n.id,
        deletable: !readOnly && n.type !== 'input' && n.type !== 'output',
        draggable: !readOnly,
        data: {
          node: n,
          title: p.titles.get(n.id) ?? t(typeKey(n.type)),
          avatar: p.avatars.get(n.id),
          mood: p.moods?.get(n.id) ?? 'idle',
          statusLabel: p.statusLabels?.get(n.id) ?? subtitleOf(n, t),
          outs: outputsOf(n, p.specs),
          typed:
            n.type === 'tool'
              ? Object.entries(n.fixed ?? {}).find(
                  ([k, v]) => v && !mappedInputs(graph, n.id).has(k),
                )?.[1]
              : undefined,
        },
      })),
    [graph, p.specs, p.titles, p.avatars, p.moods, p.statusLabels, p.selection, readOnly, t],
  )
}

function useFlowEdges(p: CanvasProps): Edge<FlowEdgeData>[] {
  const t = useT()
  const { graph, readOnly } = p
  const dark = useDark()
  return useMemo(() => {
    const colors = (id: string) =>
      colorsOf(
        graph.nodes.find((n) => n.id === id),
        p.avatars.get(id),
      )
    return graph.edges.map((e) => ({
      id: e.id,
      source: e.from.node,
      sourceHandle: e.from.side ?? e.from.port ?? 'out',
      target: e.to,
      targetHandle: e.to_side ?? 'in',
      type: 'flow',
      selected: p.selection?.kind === 'edge' && p.selection.id === e.id,
      deletable: !readOnly,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 16,
        height: 16,
        color: colors(e.from.node)[dark ? 1 : 0],
      },
      data: {
        packet: p.packets?.get(e.id),
        accent: colors(e.from.node)[dark ? 1 : 0],
        light: colors(e.from.node)[0],
        dark: colors(e.from.node)[1],
        label:
          e.from.port === 'true' || e.from.port === 'false'
            ? t(`helpers.port.${e.from.port}`)
            : e.map.map((m) => m.input).join(', '),
      },
    }))
  }, [graph.edges, graph.nodes, p.packets, p.avatars, p.selection, readOnly, t, dark])
}
