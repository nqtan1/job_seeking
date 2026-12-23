import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { components } from '@/lib/api/schema'
import type { RunState } from '@/lib/useRunEvents'
import { useStartRun } from './api'
import { useAutomateText } from './messages'

type Field = components['schemas']['InputField']

/** Run the saved version: the Start fields, then "Run now"; the run's state is said below it. */
export function RunBar({
  flowId,
  fields,
  dirty,
  empty,
  state,
  onStarted,
}: {
  flowId: string
  fields: Field[]
  dirty: boolean
  empty: boolean
  state: RunState | null
  onStarted: (runId: string) => void
}) {
  const t = useAutomateText()
  const start = useStartRun(flowId)
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const busy = state === 'connecting' || state === 'running' || state === 'waiting'
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (empty) return
        start.mutate(inputs, { onSuccess: (run) => onStarted(run.id) })
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        {fields.map((f) => (
          <div key={f.name} className="min-w-40 flex-1 space-y-1.5">
            <Label htmlFor={`run-${f.name}`}>
              {t('a.inputs')}: {f.label}
            </Label>
            <Input
              id={`run-${f.name}`}
              value={inputs[f.name] ?? ''}
              required={f.required}
              onChange={(e) => setInputs({ ...inputs, [f.name]: e.target.value })}
            />
          </div>
        ))}
        <Button
          type="submit"
          disabled={dirty || busy}
          aria-disabled={empty || undefined}
          aria-describedby={empty ? 'run-empty' : undefined}
          className={empty ? 'opacity-50' : undefined}
          loading={start.isPending}
        >
          {busy ? t('a.running') : t('a.run')}
        </Button>
      </div>
      {empty && (
        <p id="run-empty" className="t-ui text-soft">
          {t('a.run_empty')}
        </p>
      )}
      {dirty && <p className="t-ui text-soft">{t('a.save_first')}</p>}
      {state && (
        <p role="status" className="t-ui text-soft">
          {t(`a.run.${state}`)}
        </p>
      )}
      <ErrorMessage error={start.error} />
    </form>
  )
}
