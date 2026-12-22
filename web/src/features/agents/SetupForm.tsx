import { useState, type FormEvent, type ReactNode } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useT } from '@/i18n'
import { toolText, useTools } from '@/lib/tools'
import { type AgentDetail, type Spec, useSaveSetup } from './api'
import { MAX_TOOLS, SOURCES, cleanOutput, givable, shapeProblem } from './lib'
import { useAgentsText } from './messages'
import { ShapeFields } from './ShapeFields'
import { useSetupText } from './setupMessages'

type Setup = Pick<
  Spec,
  'instructions' | 'tools' | 'run_tools' | 'context_sources' | 'inputs' | 'output'
>

const BOX = 'size-4 accent-vermilion'

/** Instructions, tools, sources, and what it takes in and gives back; Save adds a new version on top of the current one. */
export function SetupForm({ agent }: { agent: AgentDetail }) {
  const t = useAgentsText()
  const ts = useSetupText()
  const save = useSaveSetup(agent)
  const base: Setup = {
    instructions: agent.spec.instructions,
    tools: agent.spec.tools ?? [],
    run_tools: agent.spec.run_tools ?? false,
    context_sources: agent.spec.context_sources,
    inputs: agent.spec.inputs ?? [],
    output: agent.spec.output,
  }
  const [draft, setDraft] = useState(base)
  const put = (patch: Partial<Setup>) => {
    if (save.data) save.reset() // the "saved" line belongs to the last save only
    setDraft((d) => ({ ...d, ...patch }))
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(base)
  const problem = shapeProblem(draft)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (dirty && !problem)
      save.mutate({ ...agent.spec, ...draft, output: draft.output && cleanOutput(draft.output) })
  }
  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div className="space-y-1">
        <label htmlFor="agent-instructions" className="t-caps text-soft">
          {t('agents.instructions')}
        </label>
        <p id="agent-instructions-hint" className="t-ui text-soft">
          {t('agents.instructions_hint')}
        </p>
        <Textarea
          id="agent-instructions"
          aria-describedby="agent-instructions-hint"
          rows={6}
          value={draft.instructions}
          onChange={(e) => put({ instructions: e.target.value })}
        />
      </div>
      <ToolChoice picked={draft.tools ?? []} runs={!!draft.run_tools} onChange={put} />
      <Choices legend={t('agents.sources')}>
        {SOURCES.map((s) => (
          <Check
            key={s}
            label={t(`agents.source.${s}`)}
            checked={draft.context_sources.includes(s)}
            onChange={(on) =>
              put({
                context_sources: on
                  ? [...draft.context_sources, s]
                  : draft.context_sources.filter((x) => x !== s),
              })
            }
          />
        ))}
      </Choices>
      {agent.spec.role === 'custom' && (
        <ShapeFields inputs={draft.inputs ?? []} output={draft.output} onChange={put} />
      )}
      {problem && (
        <p role="alert" className="t-ui text-destructive">
          {ts(`problem.${problem}`)}
        </p>
      )}
      <ErrorMessage error={save.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={!dirty || !!problem || !!save.data}
          loading={save.isPending}
        >
          {t('agents.save')}
        </Button>
        <p role="status" className="t-ui text-soft">
          {save.data ? t('agents.saved', { n: save.data.version }) : ''}
        </p>
      </div>
    </form>
  )
}

/** The tools it may use, and whether it uses them in a flow's run too (off: in chat only). */
function ToolChoice({
  picked,
  runs,
  onChange,
}: {
  picked: string[]
  runs: boolean
  onChange: (patch: Partial<Setup>) => void
}) {
  const t = useAgentsText()
  const ts = useSetupText()
  const tt = useT()
  const tools = useTools()
  return (
    <>
      <Choices legend={t('agents.tools')} hint={t('agents.tools_max', { max: MAX_TOOLS })}>
        {tools.error ? (
          <ErrorMessage error={tools.error} />
        ) : tools.isPending ? (
          <ListSkeleton rows={2} />
        ) : (
          tools.data
            .filter(givable)
            .map(({ id }) => (
              <Check
                key={id}
                label={toolText(tt, id, 'name')}
                checked={picked.includes(id)}
                disabled={!picked.includes(id) && picked.length >= MAX_TOOLS}
                onChange={(on) =>
                  onChange({ tools: on ? [...picked, id] : picked.filter((x) => x !== id) })
                }
              />
            ))
        )}
      </Choices>
      {picked.length > 0 && (
        <div>
          <Check
            label={ts('run_tools')}
            checked={runs}
            onChange={(on) => onChange({ run_tools: on })}
          />
          <p className="t-ui text-soft">{ts('run_tools_hint')}</p>
        </div>
      )}
    </>
  )
}

function Choices({
  legend,
  hint,
  children,
}: {
  legend: string
  hint?: string
  children: ReactNode
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="t-caps text-soft">{legend}</legend>
      {hint && <p className="t-ui text-soft">{hint}</p>}
      <div className="grid gap-x-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  )
}

function Check({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className="t-body flex min-h-11 items-center gap-2 has-disabled:opacity-50">
      <input
        type="checkbox"
        className={BOX}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  )
}
