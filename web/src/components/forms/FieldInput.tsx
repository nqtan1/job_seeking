import type { ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { components } from '@/lib/api/schema'
import { cn } from 'cn'
import { useFormText } from './messages'

type Field = components['schemas']['FieldOut']

const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** One field of a settings spec, by its kind; `value` is what the input shows (text for lists and numbers). */
export function FieldInput({
  id,
  field: f,
  value,
  invalid,
  onChange,
  children,
}: {
  id: string
  field: Field
  value: unknown
  invalid: boolean
  onChange: (v: unknown) => void
  children: ReactNode
}) {
  const { w } = useFormText()
  const aria = {
    id,
    'aria-invalid': invalid || undefined,
    'aria-describedby': invalid ? `${id}-err` : f.kind === 'secret' ? `${id}-hint` : undefined,
  }
  if (f.kind === 'switch')
    return (
      <div className="flex items-center gap-3">
        <span id={`${id}-l`} className="t-body flex-1">
          {children}
        </span>
        <Switch {...aria} on={value === true} onChange={onChange} labelledBy={`${id}-l`} />
      </div>
    )
  const text = {
    ...aria,
    value: String(value ?? ''),
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  }
  return (
    <>
      <label htmlFor={id} className="t-ui block text-soft">
        {children}
      </label>
      {f.kind === 'choice' ? (
        <NativeSelect {...text}>
          <NativeSelectOption value="" disabled={f.required}>
            {w('form.any')}
          </NativeSelectOption>
          {f.choices.map((c) => (
            <NativeSelectOption key={c} value={c}>
              {c}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : f.kind === 'list' ? (
        <Textarea {...text} rows={3} />
      ) : f.kind === 'number' ? (
        <Input
          {...text}
          type="number"
          inputMode="numeric"
          min={f.min ?? undefined}
          max={f.max ?? undefined}
          className="w-32"
        />
      ) : (
        <Input {...text} type={f.kind === 'secret' ? 'password' : 'text'} autoComplete="off" />
      )}
    </>
  )
}

function Switch({
  on,
  onChange,
  labelledBy,
  ...aria
}: {
  id: string
  on: boolean
  onChange: (v: boolean) => void
  labelledBy: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  return (
    <button
      {...aria}
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      onClick={() => onChange(!on)}
      className={cn(
        'h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors duration-(--motion-quick)',
        on ? 'bg-ink' : 'bg-rule',
        FOCUS,
      )}
    >
      <span
        className={cn(
          'block size-4 rounded-full bg-paper transition-transform duration-(--motion-quick)',
          on && 'translate-x-4',
        )}
      />
    </button>
  )
}
