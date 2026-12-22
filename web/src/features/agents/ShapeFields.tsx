import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Fields } from '@/features/helpers/Fields'
import { MAX_FIELDS, MAX_INPUTS, freeName, toName } from '@/features/helpers/graph'
import type { Spec } from './api'
import { FIELD_TYPES } from './lib'
import { useSetupText } from './setupMessages'

type Output = NonNullable<Spec['output']>
type Field = NonNullable<Output['fields']>[number]
type Shape = { inputs?: Spec['inputs']; output?: Output }

/** What an agent takes in and gives back: the names a flow links to. */
export function ShapeFields({
  inputs,
  output = { kind: 'text', fields: [] },
  onChange,
}: {
  inputs: NonNullable<Spec['inputs']>
  output?: Output
  onChange: (patch: Shape) => void
}) {
  const t = useSetupText()
  const fields = output.fields ?? []
  const set = (next: Field[]) => onChange({ output: { kind: 'fields', fields: next } })
  const added: Field = {
    name: freeName(
      'field',
      fields.map((f) => f.name),
    ),
    type: 'text',
    options: [],
  }
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="t-caps text-soft">{t('inputs')}</legend>
        <p className="t-ui text-soft">{t('inputs_hint')}</p>
        <Fields
          value={inputs}
          max={MAX_INPUTS}
          min={0}
          onChange={(v) => onChange({ inputs: v.map((f) => ({ required: true, ...f })) })}
        />
      </fieldset>
      <fieldset tabIndex={-1} className="space-y-2 outline-none">
        <legend className="t-caps text-soft">{t('answer')}</legend>
        <NativeSelect
          aria-label={t('answer')}
          value={output.kind}
          onChange={(e) =>
            e.target.value === 'text'
              ? onChange({ output: { kind: 'text', fields } })
              : set(fields.length ? fields : [added])
          }
        >
          <option value="text">{t('answer_text')}</option>
          <option value="fields">{t('answer_fields')}</option>
        </NativeSelect>
        {output.kind === 'fields' && (
          <>
            <p className="t-ui text-soft">{t('answer_hint')}</p>
            {fields.map((f, i) => (
              <Row
                key={i}
                n={i + 1}
                field={f}
                onChange={(next) => set(fields.map((x, k) => (k === i ? next : x)))}
                onRemove={
                  fields.length > 1 ? () => set(fields.filter((_, k) => k !== i)) : undefined
                }
              />
            ))}
            {fields.length < MAX_FIELDS && (
              <Button variant="outline" size="sm" onClick={() => set([...fields, added])}>
                <Plus data-icon="inline-start" />
                {t('add_field')}
              </Button>
            )}
          </>
        )}
      </fieldset>
    </>
  )
}

function Row({
  n,
  field,
  onChange,
  onRemove,
}: {
  n: number
  field: Field
  onChange: (f: Field) => void
  onRemove?: () => void
}) {
  const t = useSetupText()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        aria-label={`${t('field_name')} ${n}`}
        className="w-40 font-mono text-xs"
        value={field.name}
        maxLength={32}
        onChange={(e) => onChange({ ...field, name: toName(e.target.value) })}
      />
      <NativeSelect
        aria-label={`${t('field_type')} ${n}`}
        value={field.type}
        onChange={(e) => {
          const type = FIELD_TYPES.find((x) => x === e.target.value)
          if (type) onChange({ ...field, type })
        }}
      >
        {FIELD_TYPES.map((x) => (
          <option key={x} value={x}>
            {t(`type.${x}`)}
          </option>
        ))}
      </NativeSelect>
      {field.type === 'choice' && (
        <Input
          aria-label={`${t('options')} ${n}`}
          placeholder={t('options')}
          className="w-56"
          value={(field.options ?? []).join(',')} // split as typed, trimmed on save
          onChange={(e) => onChange({ ...field, options: e.target.value.split(',') })}
        />
      )}
      {onRemove && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`${t('remove')}: ${field.name || n}`}
          onClick={(e) => {
            e.currentTarget.closest('fieldset')?.focus() // the row goes: keep the place
            onRemove()
          }}
        >
          <X />
        </Button>
      )}
    </div>
  )
}
