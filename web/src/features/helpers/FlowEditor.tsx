import { type Dispatch, type SetStateAction, useMemo, useState } from 'react'
import { SearchX } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { buttonVariants } from '@/components/ui/button'
import '@/features/helpers/lib'
import { useT } from '@/i18n'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import {
  type Agent,
  type FlowDetail,
  type Handoff,
  type Run,
  useAgents,
  useFlow,
  usePatchFlow,
  useSpecs,
  useToolTable,
} from './api'
import { toolText } from '@/lib/tools'
import { isLive, useRun } from '@/lib/flowRun'
import { useLabels } from './lib'
import { Details, LeaveGuard } from './ui'
import { DataFlowTable, ValidationPanel } from './FlowPanels'
import { type Graph, type Issue, type Refusal, type Specs, isBlank } from './graph'
import { RecentRuns } from './RunParts'
import { SchedulePanel } from './Schedules'
import { usePlayback } from './playback'
import type { Selection } from './Canvas'
import { RunDialog } from './RunDialog'
import { FlowScope } from './FlowScope'
import { useFlowDraft } from './useFlowDraft'
import {
  GraphView,
  LayoutButton,
  NameInput,
  Notices,
  RunActions,
  SidePanel,
  StepAdder,
  type View,
  ViewToggle,
} from './FlowEditorParts'

const NO_HANDOFFS: Handoff[] = []
const initialView = (): View =>
  window.matchMedia?.('(min-width: 1024px)').matches ? 'canvas' : 'steps'

/** The whole flow editor: its own page (`/automations/:flowId`), or beside the list of flows in
 *  Automate (`id`; `runId` = the run to show first). */
export function FlowEditor({ id, runId }: { id?: string; runId?: string }) {
  const t = useT()
  const params = useParams()
  const flowId = id ?? params.flowId
  const back = id ? undefined : { to: '/automate', label: t('helpers.back_flows') }
  const flow = useFlow(flowId)
  const tools = useToolTable() // the ports of every action step
  if (flow.data && tools.data)
    return <Editor key={flow.data.id} detail={flow.data} back={back} runId={runId} />
  return (
    <Page title={t('helpers.flow.title')} back={back}>
      {(flow.error as { code?: string } | null)?.code === 'not_found' ? (
        <EmptyState
          icon={SearchX}
          title={t('app.not_found')}
          description={t('err.not_found')}
          action={
            <Link to="/automate" className={buttonVariants()}>
              {t('helpers.back_flows')}
            </Link>
          }
        />
      ) : flow.error || tools.error ? (
        <ErrorMessage error={flow.error ?? tools.error} />
      ) : (
        <ListSkeleton />
      )}
    </Page>
  )
}

type EditorProps = {
  detail: FlowDetail
  back?: { to: string; label: string }
  runId?: string
}

function Editor({ detail, back, runId }: EditorProps) {
  const t = useT()
  const draft = useFlowDraft(detail)
  const { graph, setGraph, saved, dirty, add } = draft
  const [view, setView] = useState<View>(initialView)
  const [selection, setSelection] = useState<Selection>(null)
  const [refused, setRefused] = useState<Refusal | null>(null)
  const runDialog = useRunDialog()
  const [fit, setFit] = useState(0)
  const [liveId, setLiveId] = useState<string | null>(runId || null) // the run shown in place, if any
  const [adding, setAdding] = useState<unknown>(null)
  const agents = useAgents()
  const { specs } = useSpecs(graph)
  const labels = useTitles(graph, agents.data)
  const patch = usePatchFlow()
  const { live, ...playback } = useLiveRun(liveId)

  const locked = liveId !== null // editing waits while a run is on screen
  const { canRun, hint } = runGate(t, draft, live)

  return (
    <Page
      title={detail.name}
      back={back}
      actions={
        <RunActions
          flowId={detail.id}
          dirty={dirty}
          base={draft.base}
          saving={add.isPending}
          canRun={canRun}
          hint={hint}
          onSave={draft.save}
          onRun={runDialog.open}
        />
      }
    >
      <div className="space-y-4">
        <Toolbar
          detail={detail}
          patch={patch}
          view={view}
          setView={setView}
          locked={locked}
          agents={agents.data}
          graph={graph}
          setGraph={setGraph}
          setSelection={setSelection}
          setRefused={setRefused}
          setAdding={setAdding}
          setFit={setFit}
        />
        <Notices
          hint={hint}
          error={add.error ?? patch.error ?? adding}
          conflict={draft.conflict}
          locked={locked}
          refused={refused}
          onReload={draft.reload}
          onKeep={draft.keepMine}
        />

        <Workspace
          flow={detail}
          issues={draft.issues}
          dirty={dirty}
          view={view}
          graph={graph}
          saved={saved}
          specs={specs}
          labels={labels}
          run={live}
          playback={playback}
          locked={locked}
          selection={selection}
          fit={fit}
          setGraph={setGraph}
          setSelection={setSelection}
          setRefused={setRefused}
          setLiveId={setLiveId}
        />

        <RunDialog
          key={runDialog.key}
          open={runDialog.running}
          flow={detail}
          graph={saved}
          specs={specs}
          onStarted={(id) => {
            runDialog.close()
            setSelection(null)
            setLiveId(id)
          }}
          onClose={runDialog.close}
        />
        <LeaveGuard dirty={dirty} leaving={draft.leaving} />
      </div>
    </Page>
  )
}

/** Step titles (tool steps named by their tool) and helper avatars. */
function useTitles(graph: Graph, agents: Agent[] | undefined) {
  const t = useT()
  const labels = useLabels(graph, agents)
  const { avatars } = labels
  const titles = useMemo(() => {
    const m = new Map(labels.titles)
    for (const n of graph.nodes) {
      if (n.type === 'tool') m.set(n.id, toolText(t, n.tool, 'name'))
    }
    return m
  }, [labels.titles, graph.nodes, t])
  return { titles, avatars }
}

/** The run shown in place of the editor, played back step by step. */
function useLiveRun(liveId: string | null) {
  const t = useT()
  const live = useRun(liveId ?? undefined).data
  const { moods, packets } = usePlayback(live?.steps, live?.handoffs ?? NO_HANDOFFS)
  const statusLabels = useMemo(
    () => new Map((live?.steps ?? []).map((s) => [s.node_id, t(`helpers.run.status.${s.status}`)])),
    [live?.steps, t],
  )
  return { live, moods, packets, statusLabels }
}

/** The graph (canvas or list) with its data-flow table and recent runs, and the side panel. */
function Workspace({
  flow,
  issues,
  dirty,
  view,
  graph,
  saved,
  specs,
  labels,
  run,
  playback,
  locked,
  selection,
  fit,
  setGraph,
  setSelection,
  setRefused,
  setLiveId,
}: {
  flow: FlowDetail
  issues: Issue[] | undefined
  dirty: boolean
  view: View
  graph: Graph
  saved: Graph
  specs: Specs
  labels: ReturnType<typeof useTitles>
  run: Run | undefined
  playback: Omit<ReturnType<typeof useLiveRun>, 'live'>
  locked: boolean
  selection: Selection
  fit: number
  setGraph: Dispatch<SetStateAction<Graph>>
  setSelection: (s: Selection) => void
  setRefused: (r: Refusal | null) => void
  setLiveId: (id: string | null) => void
}) {
  return (
    <>
      {!locked && (
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
          <Checks graph={graph} titles={labels.titles} issues={issues} onJump={setSelection} />
          <SchedulePanel flow={flow} graph={saved} specs={specs} dirty={dirty} />
        </div>
      )}
      <div
        className={
          locked || selection ? 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]' : 'grid gap-4'
        }
      >
        <div className="min-w-0 space-y-4">
          <GraphView
            view={view}
            graph={graph}
            specs={specs}
            labels={labels}
            live={playback}
            locked={locked}
            selection={selection}
            fit={fit}
            setGraph={setGraph}
            setSelection={setSelection}
            setRefused={setRefused}
          />
          <Details>
            <DataFlowTable
              graph={graph}
              titles={labels.titles}
              avatars={labels.avatars}
              handoffs={run?.handoffs}
              onSelect={setSelection}
            />
            <RecentRuns flowId={flow.id} />
          </Details>
        </div>
        {(locked || selection) && (
          <div className={`space-y-4 ${locked ? 'order-first lg:order-none' : ''}`}>
            <SidePanel
              locked={locked}
              run={run}
              saved={saved}
              graph={graph}
              specs={specs}
              labels={labels}
              moods={playback.moods}
              selection={selection}
              setLiveId={setLiveId}
              setGraph={setGraph}
            />
          </div>
        )}
      </div>
    </>
  )
}

/** A blank flow gets one next step to take; otherwise the checks (ready, or what is wrong). */
function Checks({ graph, ...panel }: { graph: Graph } & Parameters<typeof ValidationPanel>[0]) {
  const t = useT()
  if (!isBlank(graph)) return <ValidationPanel {...panel} />
  return (
    <p role="status" className="rounded-xl bg-primary/10 px-3 py-2 text-sm">
      {t('helpers.flow.first_step')}
    </p>
  )
}

/** Run waits for a saved, valid flow and no run already going. */
function runGate(
  t: ReturnType<typeof useT>,
  draft: ReturnType<typeof useFlowDraft>,
  live: Run | undefined,
) {
  const { dirty, add } = draft
  const errors = (draft.issues ?? []).filter((i) => i.severity === 'error').length
  const canRun = !dirty && errors === 0 && !add.isPending && !(live && isLive(live.status))
  const hint =
    canRun || isBlank(draft.graph) // a blank flow: the line under the toolbar says what to do
      ? ''
      : dirty
        ? t('helpers.run_save_first')
        : errors
          ? t('helpers.run_fix_first')
          : ''
  return { canRun, hint }
}

/** A fresh run dialog (and idempotency key) per opening. */
function useRunDialog() {
  const [running, setRunning] = useState(false)
  const [key, setKey] = useState(0)
  const open = () => {
    setKey((k) => k + 1)
    setRunning(true)
  }
  return { running, key, open, close: () => setRunning(false) }
}

/** Name, view switch, "Add a step" and auto-arrange. */
function Toolbar({
  detail,
  patch,
  view,
  setView,
  locked,
  agents,
  graph,
  setGraph,
  setSelection,
  setRefused,
  setAdding,
  setFit,
}: {
  detail: FlowDetail
  patch: ReturnType<typeof usePatchFlow>
  view: View
  setView: (v: View) => void
  locked: boolean
  agents: Agent[] | undefined
  graph: Graph
  setGraph: Dispatch<SetStateAction<Graph>>
  setSelection: (s: Selection) => void
  setRefused: (r: Refusal | null) => void
  setAdding: (e: unknown) => void
  setFit: Dispatch<SetStateAction<number>>
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <ViewToggle view={view} setView={setView} />
      <StepAdder
        disabled={locked}
        helpers={(agents ?? []).filter((a) => !a.archived)}
        graph={graph}
        setGraph={setGraph}
        setSelection={setSelection}
        setRefused={setRefused}
        setAdding={setAdding}
      />
      <div className="flex flex-wrap items-center gap-1 sm:ml-auto">
        {view === 'canvas' && (
          <LayoutButton disabled={locked} setGraph={setGraph} setFit={setFit} />
        )}
        <NameInput detail={detail} patch={patch} />
      </div>
      <div className="basis-full">
        <FlowScope
          nodes={graph.nodes}
          scope={graph.scope}
          onChange={(scope) => setGraph((g) => ({ ...g, scope }))}
          disabled={locked}
        />
      </div>
    </div>
  )
}
