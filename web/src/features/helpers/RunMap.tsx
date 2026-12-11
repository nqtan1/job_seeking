import { type ReactNode, Suspense, lazy, useId, useMemo, useState } from 'react'
import { useT } from '@/i18n'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import type { Run, useSpecs } from './api'
import { EdgeInspector } from './FlowPanels'
import type { Graph } from './graph'
import type { useLabels } from './lib'
import { nowDoing } from './monitor'
import { type usePlayback, useErrText } from './playback'
import { StepsList } from './StepsList'
import type { Selection } from './Canvas'

const Canvas = lazy(() => import('./Canvas'))

type Labels = ReturnType<typeof useLabels>
type Moods = ReturnType<typeof usePlayback>['moods']
type Packets = ReturnType<typeof usePlayback>['packets']

function MapToolbar({
  headingId,
  view,
  setView,
}: {
  headingId: string
  view: 'canvas' | 'steps'
  setView: (v: 'canvas' | 'steps') => void
}) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2
        id={headingId}
        className="flex-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
      >
        {t('helpers.ui.map')}
      </h2>
      <div role="group" aria-label={t('helpers.view')} className="flex gap-1">
        {(['canvas', 'steps'] as const).map((v) => (
          <Button
            key={v}
            size="sm"
            variant={view === v ? 'default' : 'outline'}
            aria-pressed={view === v}
            onClick={() => setView(v)}
          >
            {t(`helpers.view.${v}`)}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** The flow as a map (canvas or steps) for one run, the selected step lit; `children` (the replay)
 *  sit under it, then the data on a picked link. */
export function MapSection({
  run,
  graph,
  specs,
  titles,
  avatars,
  moods,
  packets,
  selection,
  onSelect,
  children,
}: {
  run: Run
  graph: Graph
  specs: ReturnType<typeof useSpecs>['specs']
  titles: Labels['titles']
  avatars: Labels['avatars']
  moods: Moods
  packets: Packets
  selection: Selection
  onSelect: (s: Selection) => void
  children: ReactNode
}) {
  const t = useT()
  const headingId = useId()
  const [view, setView] = useState<'canvas' | 'steps'>(() =>
    window.matchMedia?.('(min-width: 1024px)').matches ? 'canvas' : 'steps',
  )
  const errText = useErrText()
  // what each step is doing now, from its live events (ADR 0045); a tick and time when done
  const statusLabels = useMemo(
    () =>
      new Map(
        run.steps.map((s) => [
          s.node_id,
          nowDoing(
            s,
            graph.nodes.find((n) => n.id === s.node_id),
            t,
            errText,
          ),
        ]),
      ),
    [run.steps, graph.nodes, t, errText],
  )
  const common = { graph, specs, titles, avatars, moods, selection, readOnly: true, onSelect }
  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 space-y-3 rounded-2xl border bg-card p-4"
    >
      <MapToolbar headingId={headingId} view={view} setView={setView} />
      {view === 'steps' ? (
        <StepsList {...common} />
      ) : (
        <Suspense fallback={<ListSkeleton rows={4} />}>
          <Canvas {...common} packets={packets} statusLabels={statusLabels} />
        </Suspense>
      )}
      {children}
      {selection?.kind === 'edge' && (
        <EdgeInspector
          key={selection.id}
          graph={graph}
          specs={specs}
          edgeId={selection.id}
          titles={titles}
          avatars={avatars}
          readOnly
          actual={run.handoffs.find((h) => h.edge_id === selection.id)}
        />
      )}
    </section>
  )
}
