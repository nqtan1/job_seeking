import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { RunAnswer } from '@/features/helpers/RunAnswer'
import { isLive, useRun } from '@/lib/flowRun'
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
  placeSteps,
  type Step,
  type Tools,
} from './lib'
import { useAutomateText } from './messages'
import { RunBar } from './RunBar'
import { StepList } from './StepList'
import { StepPanel } from './StepPanel'

const KEYS = ['step', 'run'] as const
type FieldErrors = { errors?: { node_id?: string }[] } | null

/** One flow as a vertical list of steps between Start and Result: add, move, set, remove, save as
 *  a version, run and watch it live. Mounted again for each saved version (its draft starts over). */
export function StepEditor({
  flow,
  tools,
  list,
}: {
  flow: FlowDetail
  tools: Tools
  list: Tool[]
}) {
  const t = useAutomateText()
  const line = lineOf(flow.graph)
  if (line) return <Editor flow={flow} saved={line} tools={tools} list={list} />
  return (
    <div className="space-y-3">
      <h1 className="t-display-m">{flow.name}</h1>
      <p className="t-note">{t('a.full_editor')}</p>
      <Link to={`/automations/${flow.id}`} className={buttonVariants({ variant: 'outline' })}>
        {t('a.open_full')}
      </Link>
    </div>
  )
}

function Editor(p: { flow: FlowDetail; saved: Line; tools: Tools; list: Tool[] }) {
  const { flow, tools } = p
  const t = useAutomateText()
  const tt = useT()
  const [s, set] = useSearchState(KEYS)
  const [line, setLine] = useState(p.saved)
  const [dirty, setDirty] = useState(false)
  const save = useSaveFlow(flow.id)
  const live = useRunEvents('flow', s.run || null)
  const edit = (steps: Step[]) => {
    setLine({ ...line, steps })
    setDirty(true)
  }
  const bad = (save.error as FieldErrors)?.errors ?? []
  const problems = (id: string) =>
    bad.some((e) => e.node_id === id)
      ? [tt('helpers.issue.generic')]
      : dirty
        ? []
        : flow.issues.filter((i) => i.node_id === id).map((i) => issueText(tt, i.code))
  const i = line.steps.findIndex((x) => x.id === s.step)
  const placed: ReadonlyMap<string, RunStep> = s.run
    ? placeSteps([line.input, ...line.steps, line.output], live.steps)
    : new Map()
  const submit = () =>
    save.mutate(
      { based_on: flow.current_version, graph: graphOf(line, flow.graph.edges, tools) },
      {
        onSuccess: () => toast(t('a.saved')),
        onError: (e) => {
          const first = (e as FieldErrors)?.errors?.[0]?.node_id
          if (first) set({ step: first })
        },
      },
    )
  return (
    <div className="space-y-4">
      <EditorHead flow={flow} dirty={dirty} saving={save.isPending} onSave={submit} />
      <SaveProblem error={save.error} fields={bad.length > 0} flowId={flow.id} />
      <RunBar
        flowId={flow.id}
        fields={line.input.fields}
        dirty={dirty}
        state={s.run ? live.state : null}
        onStarted={(run) => set({ run })}
      />
      <RanAnswer runId={s.run} name={flow.name} />
      <Rule />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <StepList
          line={line}
          placed={placed}
          runId={s.run}
          selected={s.step}
          problems={problems}
          tools={p.list}
          onSelect={(id) => set({ step: id === s.step ? '' : id })}
          onReorder={(id, to) => edit(moveTo(line.steps, id, to))}
          onAdd={(tool, at = line.steps.length) => {
            const id = crypto.randomUUID()
            edit(
              insertAt(
                line.steps,
                { id, type: 'tool', tool, settings: {}, position: { x: 0, y: 0 } },
                at,
              ),
            )
            set({ step: id })
          }}
        />
        <div className="min-w-0 max-lg:order-first">
          {i >= 0 && (
            <StepPanel
              step={line.steps[i]}
              n={i + 1}
              count={line.steps.length}
              tools={tools}
              error={save.error}
              onMove={(by) => edit(move(line.steps, line.steps[i].id, by))}
              onRemove={() => {
                edit(line.steps.filter((_, j) => j !== i))
                set({ step: '' })
              }}
              onSettings={(c) =>
                edit(line.steps.map((x, j) => (j === i ? applySettings(x, c) : x)))
              }
            />
          )}
        </div>
      </div>
      <Rule />
      <ArchiveFlow id={flow.id} />
    </div>
  )
}

/** The answer of the run just made, once it is done, and the way to its full page. */
function RanAnswer({ runId, name }: { runId: string; name: string }) {
  const t = useAutomateText()
  const run = useRun(runId || undefined).data
  if (!run || isLive(run.status)) return null
  return (
    <>
      <RunAnswer run={run} name={name} />
      <Link to={`/automations/runs/${run.id}`} className="t-ui block pb-4 text-vermilion underline">
        {t('a.open_run')}
      </Link>
    </>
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
      <div className="min-w-0 flex-1">
        <Kicker>{t('a.version', p.flow.current_version)}</Kicker>
        <h1 className="t-display-m">{p.flow.name}</h1>
      </div>
      {p.dirty && <span className="t-ui text-soft">{t('a.unsaved')}</span>}
      <Link to={`/automations/${p.flow.id}`} className={buttonVariants({ variant: 'outline' })}>
        {t('a.open_canvas')}
      </Link>
      <Button variant="outline" disabled={!p.dirty} loading={p.saving} onClick={p.onSave}>
        {t('a.save')}
      </Button>
    </header>
  )
}
