import { ChevronRight } from 'lucide-react'
import { type Dispatch, type SetStateAction, Suspense, lazy, useMemo, useState } from 'react'
import { cn } from 'cn'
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
  mapOpen,
  setMapOpen,
  view,
  setView,
}: {
  mapOpen: boolean
  setMapOpen: Dispatch<SetStateAction<boolean>>
  view: 'canvas' | 'steps'
  setView: (v: 'canvas' | 'steps') => void
}) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={mapOpen}
        onClick={() => setMapOpen((o) => !o)}
        className="-ml-1 text-base font-semibold"
      >
        <ChevronRight
          data-icon="inline-start"
          className={cn('transition-transform duration-200', mapOpen && 'rotate-90')}
        />
        {t('helpers.ui.map')}
      </Button>
      <span className="flex-1" />
      <div role="group" aria-label={t('helpers.view')} className="flex gap-1">
        {(['canvas', 'steps'] as const).map((v) => (
          <Button
            key={v}
            size="sm"
            variant={view === v ? 'default' : 'outline'}
            aria-pressed={view === v}
            onClick={() => {
              setView(v)
              setMapOpen(true)
            }}
          >
            {t(`helpers.view.${v}`)}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** The flow as a map (canvas or steps) for one run, with the data on a picked link. */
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
}) {
  const t = useT()
  const desktop = window.matchMedia?.('(min-width: 1024px)').matches === true
  const [mapOpen, setMapOpen] = useState(desktop)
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
    <section className="space-y-3">
      <MapToolbar mapOpen={mapOpen} setMapOpen={setMapOpen} view={view} setView={setView} />
      {mapOpen &&
        (view === 'steps' ? (
          <StepsList {...common} />
        ) : (
          <Suspense fallback={<ListSkeleton rows={4} />}>
            <Canvas {...common} packets={packets} statusLabels={statusLabels} />
          </Suspense>
        ))}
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
