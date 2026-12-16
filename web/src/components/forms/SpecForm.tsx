import { useState, type FormEvent } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import type { components } from '@/lib/api/schema'
import { FieldInput } from './FieldInput'
import { useFormText, type FormKey } from './messages'

type Field = components['schemas']['FieldOut']
type Values = Record<string, unknown>

/** The field errors of a 422 problem, by key (`errors: [{field, code}]`). */
const fieldErrors = (error: unknown): Record<string, string> =>
  Object.fromEntries(
    ((error as { errors?: Record<string, string>[] } | null)?.errors ?? []).map((e) => [
      e.field,
      e.code,
    ]),
  )

/** What the server stores for what the person typed: lists one per line, numbers as integers. */
function toValue(f: Field, raw: unknown): unknown {
  if (f.kind === 'list')
    return String(raw)
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean)
  if (f.kind === 'number') return raw === '' ? null : Math.trunc(Number(raw))
  return raw
}

/** What the input shows for a stored value. */
function toInput(f: Field, v: unknown): unknown {
  if (f.kind === 'list') return Array.isArray(v) ? v.join('\n') : ''
  if (f.kind === 'number') return typeof v === 'number' ? String(v) : ''
  if (f.kind === 'secret') return ''
  return f.kind === 'switch' ? v : (v ?? '')
}

/** One form for any settings spec (contracts §6): renders `fields` and sends only what changed.
 *  A secret shows whether it is set, never its value; left empty it is not sent (kept). */
export function SpecForm({
  id,
  fields,
  values,
  pending,
  error,
  onSave,
}: {
  id: string
  fields: Field[]
  values: Values
  pending?: boolean
  error?: unknown
  onSave: (changed: Values) => void
}) {
  const { w, label } = useFormText()
  const [draft, setDraft] = useState<Values>({})
  const bad = fieldErrors(error)
  const changed: Values = {}
  for (const f of fields) {
    if (!(f.key in draft)) continue
    const v = toValue(f, draft[f.key])
    if (
      f.kind === 'secret'
        ? v !== ''
        : JSON.stringify(v) !== JSON.stringify(values[f.key] ?? toValue(f, ''))
    )
      changed[f.key] = v
  }
  const dirty = Object.keys(changed).length > 0
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (dirty) onSave(changed)
  }
  return (
    <form onSubmit={submit} className="space-y-1" noValidate>
      {fields.map((f) => {
        const fid = `${id}-${f.key}`
        const err = bad[f.key]
        const v = f.key in draft ? draft[f.key] : toInput(f, values[f.key])
        const put = (x: unknown) => setDraft((d) => ({ ...d, [f.key]: x }))
        return (
          <div key={f.key} className="border-b border-dotted border-rule py-2">
            <FieldInput id={fid} field={f} value={v} invalid={!!err} onChange={put}>
              {label(f.label_key)}
              {f.required && <span className="text-soft"> ({w('form.required')})</span>}
            </FieldInput>
            {f.kind === 'secret' && (
              <p id={`${fid}-hint`} className="t-ui text-soft">
                {(values[f.key] as { set?: boolean } | undefined)?.set
                  ? w('form.secret_set')
                  : w('form.secret_unset')}
              </p>
            )}
            {f.kind === 'list' && <p className="t-ui text-soft">{w('form.list_hint')}</p>}
            {err && (
              <p id={`${fid}-err`} role="alert" className="t-ui text-vermilion">
                {w(`form.err.${err}` as FormKey) || err}
              </p>
            )}
          </div>
        )
      })}
      {Object.keys(bad).length === 0 && <ErrorMessage error={error} />}
      <div className="pt-3">
        <Button type="submit" disabled={!dirty} loading={pending}>
          {w('form.save')}
        </Button>
      </div>
    </form>
  )
}
