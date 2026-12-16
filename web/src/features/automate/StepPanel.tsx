import { SpecForm } from '@/components/forms/SpecForm'
import { Kicker } from '@/components/type/Kicker'
import { useT } from '@/i18n'
import { toolText } from '@/lib/tools'
import { ACT, type Step, type Tools } from './lib'
import { useAutomateText } from './messages'

/** The chosen step: move it, remove it, and set it with the form of its tool's `settings` fields.
 *  `error` is the last save's 422; only this step's field errors reach its form. */
export function StepPanel({
  step,
  n,
  count,
  tools,
  error,
  onMove,
  onRemove,
  onSettings,
}: {
  step: Step
  n: number
  count: number
  tools: Tools
  error: unknown
  onMove: (by: -1 | 1) => void
  onRemove: () => void
  onSettings: (changed: Record<string, unknown>) => void
}) {
  const t = useAutomateText()
  const tt = useT()
  const fields = tools.get(step.tool)?.settings ?? []
  const all = (error as { errors?: { node_id?: string }[] } | null)?.errors
  const mine = all && { ...(error as object), errors: all.filter((e) => e.node_id === step.id) }
  return (
    <section aria-labelledby="automate-step" className="space-y-2">
      <Kicker>{t('a.step_n', n)}</Kicker>
      <h2 id="automate-step" className="t-display-m">
        {toolText(tt, step.tool, 'name')}
      </h2>
      <div className="flex flex-wrap gap-x-4">
        <button type="button" className={ACT} disabled={n === 1} onClick={() => onMove(-1)}>
          ↑ {t('a.up')}
        </button>
        <button type="button" className={ACT} disabled={n === count} onClick={() => onMove(1)}>
          ↓ {t('a.down')}
        </button>
        <span className="flex-1" />
        <button type="button" className={ACT} onClick={onRemove}>
          {t('a.remove')}
        </button>
      </div>
      {fields.length ? (
        <>
          <SpecForm
            key={step.id}
            id={`step-${step.id}`}
            fields={fields}
            values={step.settings}
            error={mine?.errors.length ? mine : null}
            onSave={onSettings}
          />
          <p className="t-note">{t('a.settings_hint')}</p>
        </>
      ) : (
        <p className="t-note">{t('a.no_settings')}</p>
      )}
    </section>
  )
}
