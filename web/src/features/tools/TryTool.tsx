import { useState } from 'react'
import { ReasonError, ReasonLine } from './StateText'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Tool } from '@/lib/tools'
import { useTryTool } from './api'
import type { State } from './lib'
import { useToolsText } from './messages'

/** "Try it": the tool's inputs as text boxes and one real run. A tool that needs a job, or is not set
 *  up, says why it cannot run here instead. */
export function TryTool({ tool, state }: { tool: Tool; state: State }) {
  const t = useToolsText()
  const run = useTryTool(tool.id)
  const [values, setValues] = useState<Record<string, string>>({})
  const missing = tool.inputs.some((i) => i.required && !(values[i.name] ?? '').trim())
  const blocked = state.tone === 'setup' || tool.needs_job
  const submit = () =>
    run.mutate(
      Object.fromEntries(
        tool.inputs
          .filter((i) => (values[i.name] ?? '').trim())
          .map((i) => [i.name, values[i.name]]),
      ),
    )
  return (
    <section aria-labelledby="tool-try" className="space-y-3">
      <Kicker>
        <span id="tool-try">{t('tools.try')}</span>
      </Kicker>
      {tool.needs_job ? (
        <p className="t-note">{t('tools.try_needs_job')}</p>
      ) : state.tone === 'setup' ? (
        <ReasonLine state={state} where={{ tool: tool.id }} />
      ) : (
        <>
          {tool.effect !== 'read' && <p className="t-note">{t('tools.try_writes')}</p>}
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            {tool.inputs.map((i) => (
              <div key={i.name} className="space-y-1">
                <Label htmlFor={`try-${tool.id}-${i.name}`}>{i.name.replaceAll('_', ' ')}</Label>
                <Input
                  id={`try-${tool.id}-${i.name}`}
                  value={values[i.name] ?? ''}
                  required={i.required}
                  onChange={(e) => setValues({ ...values, [i.name]: e.target.value })}
                />
              </div>
            ))}
            <Button type="submit" disabled={blocked || missing} loading={run.isPending}>
              {run.isPending ? t('tools.try_running') : t('tools.try_run')}
            </Button>
          </form>
        </>
      )}
      <ReasonError error={run.error} />
      {run.data && (
        <dl aria-live="polite" className="space-y-2 border-y border-ink py-2">
          {Object.entries(run.data.outputs).map(([k, v]) => (
            <div key={k}>
              <dt className="t-caps text-soft">{k.replaceAll('_', ' ')}</dt>
              <dd className="t-body whitespace-pre-wrap break-words">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
