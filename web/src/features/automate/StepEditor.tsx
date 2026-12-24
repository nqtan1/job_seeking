import { useQueryClient } from '@tanstack/react-query'
import { MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useFlowRuns, useSchedules } from '@/features/helpers/api'
import { FlowEditor } from '@/features/helpers/FlowEditor'
import { FlowScope } from '@/features/helpers/FlowScope'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button, buttonVariants } from '@/components/ui/button'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { type RunStep, useRunEvents } from '@/lib/useRunEvents'
import { useSearchState } from '@/lib/useSearchState'
import { issueText, type Tool } from '@/lib/tools'
import { type FlowDetail, useSaveFlow } from './api'
import { ArchiveFlow } from './ArchiveFlow'
import { automateKeys } from './keys'
import {
  applySettings,
  graphOf,
  insertAt,
  type Line,
  lineOf,
  move,
  moveTo,
  newStep,
  placeSteps,
  type Step,
  type Tools,
} from './lib'
import { useAutomateText } from './messages'
import { RunBar } from './RunBar'
import { RunPane, ScheduleLine } from './RunPane'
import { StepList } from './StepList'
import { StepPanel } from './StepPanel'

const KEYS = ['step', 'run'] as const
type FieldErrors = { errors?: { node_id?: string }[] } | null

/** One flow as a vertical list of steps between Start and Result: add, move, set, remove, save as
 *  a version, run and watch it live. Mounted again for each saved version (its draft starts over).
 *  A flow with agents or branches is no list: the full editor opens in the same place. */
export function StepEditor({
  flow,
  tools,
  list,
}: {
  flow: FlowDetail
  tools: Tools
  list: Tool[]
}) {
  const [{ run }] = useSearchState(KEYS)
  const line = lineOf(flow.graph)
  const [full] = useState(!line) // a save that leaves a plain list does not swap the editor in use
  if (full || !line) return <FlowEditor id={flow.id} runId={run} />
  return <Editor key={flow.current_version} flow={flow} saved={line} tools={tools} list={list} />
}

/** Chat with the saved flow: its agents answer as a team (ADR 0070). */
function ChatLink({ flowId }: { flowId: string }) {
  return (
    <Link to={`/chat?flow=${flowId}`} className={buttonVariants({ variant: 'outline' })}>
      <MessageCircle aria-hidden /> {useT()('menu.chat_flow')}
    </Link>
  )
}

/** Unsaved-edits flag; the browser asks before a reload or close while it is set. */
function useDirty() {
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  return [dirty, setDirty] as const
}

function Editor(p: { flow: FlowDetail; saved: Line; tools: Tools; list: Tool[] }) {
  const { flow, tools } = p
  const t = useAutomateText()
  const tt = useT()
  const [s, set] = useSearchState(KEYS)
  const [line, setLine] = useState(p.saved)
  const [dirty, setDirty] = useDirty()
  const save = useSaveFlow(flow.id)
  const runs = useFlowRuns(flow.id).data
  const runId = s.run || runs?.[0]?.id || '' // the latest run shows until another is picked
  const live = useRunEvents('flow', runId || null)
  const cadence = useSchedules(flow.id).data?.find((x) => x.enabled)?.cadence
  const change = (part: Partial<Line>) => {
    setLine({ ...line, ...part })
    setDirty(true)
  }
  const edit = (steps: Step[]) => change({ steps })
  const remove = (id: string) => (edit(line.steps.filter((x) => x.id !== id)), set({ step: '' }))
  const bad = (save.error as FieldErrors)?.errors ?? []
  const problems = (id: string) =>
    bad.some((e) => e.node_id === id)
      ? [tt('helpers.issue.generic')]
      : dirty
        ? []
        : flow.issues.filter((i) => i.node_id === id).map((i) => issueText(tt, i.code))
  const i = line.steps.findIndex((x) => x.id === s.step)
  const placed: ReadonlyMap<string, RunStep> = runId
    ? placeSteps([line.input, ...line.steps, line.output], live.steps)
    : new Map()
  const submit = () =>
    save.mutate(
      {
        based_on: flow.current_version,
        graph: graphOf(line, flow.graph.edges, tools),
      },
      {
        onSuccess: () => toast(t('a.saved')),
        onError: (e) => {
          const first = (e as FieldErrors)?.errors?.[0]?.node_id
          if (first) set({ step: first })
        },
      },
    )
  return (
    <div className="flex flex-col gap-4 pane:h-full">
      <EditorHead flow={flow} dirty={dirty} saving={save.isPending} onSave={submit} />
      <SaveProblem error={save.error} fields={bad.length > 0} flowId={flow.id} />
      <ScheduleLine cadence={cadence} />
      <FlowScope nodes={line.steps} scope={line.scope} onChange={(scope) => change({ scope })} />
      <RunBar
        flowId={flow.id}
        fields={line.input.fields}
        dirty={dirty}
        empty={line.steps.length === 0}
        state={s.run ? live.state : null}
        onStarted={(run) => set({ run })}
      />
      {/* wide windows: the run | the steps, each scrolling by itself; narrower, both scroll as one */}
      <div className="grid gap-8 border-t border-rule pt-4 pane:min-h-80 pane:flex-1 pane:overflow-y-auto xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:pane:grid-rows-[minmax(0,1fr)] xl:pane:overflow-visible">
        <RunPane flowId={flow.id} runId={runId} onPick={(run) => set({ run })} />
        <div className="relative min-w-0 space-y-6 xl:pane:overflow-y-auto xl:pr-2">
          <StepList
            line={line}
            placed={placed}
            runId={runId}
            selected={s.step}
            problems={problems}
            tools={p.list}
            onSelect={(id) => set({ step: id === s.step ? '' : id })}
            onReorder={(id, to) => edit(moveTo(line.steps, id, to))}
            onRemove={remove}
            onAdd={(tool, at = line.steps.length) => {
              const step = newStep(tool)
              edit(insertAt(line.steps, step, at))
              set({ step: step.id })
            }}
          />
          {i >= 0 && (
            <StepPanel
              step={line.steps[i]}
              n={i + 1}
              count={line.steps.length}
              tools={tools}
              error={save.error}
              onMove={(by) => edit(move(line.steps, line.steps[i].id, by))}
              onRemove={() => remove(line.steps[i].id)}
              onSettings={(c) =>
                edit(line.steps.map((x, j) => (j === i ? applySettings(x, c) : x)))
              }
            />
          )}
          <Rule />
          <ArchiveFlow id={flow.id} />
        </div>
      </div>
    </div>
  )
}

/** Why the save failed: someone saved first (409, reload), else the error; field errors (422)
 *  show on their steps instead. */
function SaveProblem(p: { error: unknown; fields: boolean; flowId: string }) {
  const t = useAutomateText()
  const qc = useQueryClient()
  if ((p.error as { status?: number } | null)?.status !== 409)
    return p.fields ? null : <ErrorMessage error={p.error} />
  return (
    <p role="alert" className="t-ui text-vermilion">
      {t('a.stale')}{' '}
      <button
        type="button"
        className="underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
        onClick={() => qc.invalidateQueries({ queryKey: automateKeys.flow(p.flowId) })}
      >
        {t('a.reload')}
      </button>
    </p>
  )
}

function EditorHead(p: { flow: FlowDetail; dirty: boolean; saving: boolean; onSave: () => void }) {
  const t = useAutomateText()
  return (
    <header className="flex flex-wrap items-end gap-3">
      {/* the title keeps a readable width: the buttons go under it when both do not fit */}
      <div className="min-w-0 flex-[1_1_20rem] break-words">
        <Kicker>{t('a.version', p.flow.current_version)}</Kicker>
        <h1 className="t-display-m">{p.flow.name}</h1>
      </div>
      {p.dirty && <span className="t-ui text-soft">{t('a.unsaved')}</span>}
      <ChatLink flowId={p.flow.id} />
      <Link to={`/automations/${p.flow.id}`} className={buttonVariants({ variant: 'outline' })}>
        {t('a.open_canvas')}
      </Link>
      <Button variant="outline" disabled={!p.dirty} loading={p.saving} onClick={p.onSave}>
        {t('a.save')}
      </Button>
    </header>
  )
}
